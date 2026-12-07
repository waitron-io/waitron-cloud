import assert from 'node:assert/strict';
import test from 'node:test';
import childProcess from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import {connect} from 'node:net';
import {networkInterfaces} from 'node:os';
import {access, readFile, rm} from 'node:fs/promises';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomInt} from 'node:crypto';
import {startBackupStorage} from '../../scripts/backup-storage-fixture.mjs';
import {createAdminPortOwner} from './storage-admin-owner.mjs';

async function readOwner(port) {
  return new Promise((resolve, reject) => {
    const socket = connect({host:'127.0.0.1', port});
    let body = '';
    socket.setTimeout(2000, () => socket.destroy(new Error('competing listener did not reply')));
    socket.setEncoding('utf8');
    socket.on('data', bytes => { body += bytes; });
    socket.on('error', reject);
    socket.on('end', () => resolve(body));
    socket.end('PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n');
  });
}

for (const {kinds, explicit} of [
  {kinds:['HTTP'], explicit:false},
  {kinds:['gRPC'], explicit:false},
  {kinds:['HTTP', 'gRPC'], explicit:false},
  {kinds:['HTTP'], explicit:true},
]) {
  test(`native storage ${explicit ? 'refuses explicit' : 'recovers from'} occupied admin ${kinds.join(' and ')} ports`, {timeout:90000}, async t => {
    const owners = [];
    const children = [];
    const roots = [];
    let storage;
    t.after(async () => {
      try { await storage?.stop(); }
      finally {
        for (const child of children) {
          if (child.exitCode !== null || child.signalCode !== null) continue;
          const exited = new Promise(resolve => child.once('exit', resolve));
          child.kill('SIGKILL');
          await exited;
        }
        await Promise.all(roots.map(root => rm(root, {recursive:true, force:true})));
        await Promise.all(owners.filter(owner => owner.server.listening).map(owner =>
          new Promise(resolve => owner.server.close(resolve))));
      }
    });
    for (const kind of kinds) {
      const marker = `owned-admin-${kind}`;
      const server = createAdminPortOwner(marker);
      owners.push({kind, marker, server});
      // Implicit admin gRPC adds 10000 to HTTP. Leave room for another 100
      // fallback choices below the service fixtures' 32768-and-up range.
      for (let attempt = 0; ; attempt++) {
        try {
          await new Promise((resolve, reject) => {
            server.once('error', reject);
            server.listen(randomInt(10000, 22668), '127.0.0.1', resolve);
          });
          break;
        } catch (error) {
          if (error.code !== 'EADDRINUSE' || attempt === 19) throw error;
        }
      }
      owners.at(-1).port = server.address().port;
    }
    const spawn = childProcess.spawn;
    t.mock.method(childProcess, 'spawn', (binary, args, options) => {
      if (args[0] !== 'mini') return spawn(binary, args, options);
      const occupied = owners.map(owner =>
        `admin.port${owner.kind === 'gRPC' ? '.grpc' : ''}=${owner.port}`);
      // Saved settings retain automatic port selection. An explicit HTTP flag
      // instead requires that exact port and cannot reproduce default fallback.
      if (!explicit) writeFileSync(join(options.env.HOME, 'data', 'mini.options'), occupied.join('\n') + '\n');
      const child = spawn(binary, [...args, ...(explicit ? occupied.map(value => '-' + value) : [])], options);
      children.push(child);
      roots.push(options.env.HOME);
      return child;
    });
    syncBuiltinESMExports();
    t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });

    if (explicit) {
      const http = owners.find(owner => owner.kind === 'HTTP');
      await assert.rejects(startBackupStorage(), error => {
        assert.match(error.message, new RegExp(`^SeaweedFS exited: .*Port allocation failed: port ${http.port} for Admin \\(specified by flag admin.port\\)`));
        assert.equal(Object.values(error.storageStartup.ports).includes(http.port), false, 'admin refusal must not impersonate a reserved service collision');
        return true;
      });
      assert.equal(children.length, 1, 'an unreserved admin refusal must not trigger the service-port retry');
    } else {
      storage = await startBackupStorage({retryPortCollision:false});
      assert.equal(children.length, 1, 'admin fallback must not restart the storage fixture');
      assert.equal(children[0].exitCode, null, 'the real storage child must remain alive');
      const log = await readFile(join(storage.root, 'store.log'), 'utf8');
      for (const owner of owners) {
        const refusal = owner.kind === 'HTTP'
          ? `Port ${owner.port} for Admin is not available on 127.0.0.1, finding alternative port`
          : `gRPC port ${owner.port} for Admin is not available, finding alternative`;
        assert.ok(log.includes(refusal), `the native child must encounter the occupied ${owner.kind} port`);
        assert.equal(await readOwner(owner.port), owner.marker);
      }
      const location = await storage.bucket('admin-collision-ready');
      assert.equal(location.endpoint, storage.endpoint);
      assert.equal(location.bucket, 'admin-collision-ready');
      await storage.stop();
      storage = undefined;
    }
    assert.ok(children[0].exitCode !== null || children[0].signalCode !== null, 'owned storage child must exit');
    for (const root of roots) await assert.rejects(access(root), {code:'ENOENT'});
    for (const owner of owners) assert.equal(await readOwner(owner.port), owner.marker, 'cleanup must preserve the competing listener');
  });
}

test('native admin gRPC accepts only loopback connections', {timeout:60000}, async t => {
  const outside = Object.values(networkInterfaces()).flat().find(entry => entry?.family === 'IPv4' && !entry.internal);
  if (!outside) return t.skip('requires a non-loopback IPv4 address');
  let pid;
  // A saved HTTP port lets SeaweedFS choose a free port and derive the implicit gRPC port.
  const adminHttp = randomInt(14000, 19000);
  const spawn = childProcess.spawn;
  t.mock.method(childProcess, 'spawn', (binary, args, options) => {
    if (args[0] !== 'mini') return spawn(binary, args, options);
    writeFileSync(join(options.env.HOME, 'data', 'mini.options'), 'admin.port=' + adminHttp + '\n');
    const child = spawn(binary, ['-v=1', ...args], options);
    pid = child.pid;
    return child;
  });
  syncBuiltinESMExports();
  t.after(() => {t.mock.restoreAll(); syncBuiltinESMExports();});
  const storage = await startBackupStorage();
  t.after(() => storage.stop());
  const log = await readFile(join(storage.root, 'store.log'), 'utf8');
  const port = Number(/gRPC port configuration[^\n]*Admin: (\d+)/.exec(log)?.[1]);
  assert.ok(port, 'find the implicit admin gRPC port in the native startup log');
  childProcess.execFileSync('lsof', ['-wnP', '-a', '-p', String(pid), '-iTCP:' + port, '-sTCP:LISTEN'], {
    timeout: 2000,
  });
  function dial(host) {
    return new Promise((resolve, reject) => {
      const socket = connect({host, port}, () => {socket.destroy(); resolve();});
      socket.on('error', reject);
      socket.setTimeout(2000, () => socket.destroy(Error('admin connection timed out')));
    });
  }
  await dial('127.0.0.1');
  await assert.rejects(dial(outside.address), {code:'ECONNREFUSED'});
});
