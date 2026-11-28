import assert from 'node:assert/strict';
import test, {after, before} from 'node:test';
import {inspect} from 'node:util';
import childProcess from 'node:child_process';
import fs from 'node:fs/promises';
import {chmod,copyFile,lstat,mkdtemp,mkdir,readFile,readdir,realpath,rm,stat} from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startBackupStorage} from '../../scripts/backup-storage-fixture.mjs';
import {prepareStorageTarSeed} from '../../scripts/fixtures/storage-tar-seed.mjs';

let seedRoot, seed, archiveName;
before(async () => {
 ({seedRoot, seed, archiveName} = await prepareStorageTarSeed());
}, {timeout:45000});
after(async () => { if (seedRoot) await rm(seedRoot, {recursive:true, force:true}); });

async function executableIdentity(fixture) {
 const path = await realpath(join(fixture.root, 'weed'));
 const {dev, ino} = await stat(path);
 return {path, dev, ino};
}

test('successive storage fixtures reuse one extracted executable', {timeout:90000}, async t => {
 const directory = await mkdtemp(join(tmpdir(), 'cloud-executable-cache-'));
 t.after(() => rm(directory, {recursive:true, force:true}));
 const cache = join(directory, 'waitron-cloud-test-binaries');
 await mkdir(cache, {mode:0o700});
 await copyFile(seed, join(cache, archiveName));

 const execute = childProcess.execFileSync;
 const extraction = t.mock.method(childProcess, 'execFileSync', (command, ...args) => execute(command, ...args));
 syncBuiltinESMExports();
 const previous = process.env.TMPDIR;
 process.env.TMPDIR = directory;
 const launches = [];
 try {
  for (let index = 0; index < 2; index++) {
   const fixture = await startBackupStorage();
   try {
    launches.push({root:fixture.root, executable:await executableIdentity(fixture)});
   } finally {
    await fixture.stop();
   }
   await assert.rejects(stat(fixture.root), {code:'ENOENT'});
  }
 } finally {
  if (previous === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = previous;
  extraction.mock.restore();
  syncBuiltinESMExports();
 }
 assert.notEqual(launches[0].root, launches[1].root);
 assert.equal(extraction.mock.calls.filter(call => call.arguments[0] === 'tar').length, 1);
 assert.deepEqual(launches[0].executable, launches[1].executable);
});

test('a group-writable cache saves the archive and always uses a private executable', {timeout:45000}, async t => {
 const directory = await mkdtemp(join(tmpdir(), 'cloud-group-cache-'));
 t.after(() => rm(directory, {recursive:true, force:true}));
 const cache = join(directory, 'waitron-cloud-test-binaries');
 await mkdir(cache);
 await chmod(cache, 0o775);

 const bytes = await readFile(seed);
 const download = t.mock.method(globalThis, 'fetch', async () => new Response(bytes));
 const execute = childProcess.execFileSync;
 const extraction = t.mock.method(childProcess, 'execFileSync', (command, args, options) => {
  if (command === 'tar') {
   assert.equal(args[1], '-', 'tar must read the verified buffer through standard input');
   assert.deepEqual(options?.input, bytes);
  }
  return execute(command, args, options);
 });
 syncBuiltinESMExports();
 const previous = process.env.TMPDIR;
 process.env.TMPDIR = directory;
 try {
  for (const cacheState of ['cold', 'warm']) {
   const fixture = await startBackupStorage();
   try {
    assert.ok((await lstat(join(fixture.root, 'weed'))).isFile(), `${cacheState} cache must use the private executable`);
    assert.deepEqual(await readdir(cache), [archiveName]);
    assert.deepEqual(await readFile(join(cache, archiveName)), bytes);
   } finally { await fixture.stop(); }
  }
  assert.equal(download.mock.callCount(), 1);
  assert.equal((await stat(cache)).mode & 0o777, 0o775);
 } finally {
  if (previous === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = previous;
  extraction.mock.restore();
  syncBuiltinESMExports();
 }
});

// A verified cached archive is read-only input; rewriting it races other extractors.
test('parallel storage fixtures consume a verified read-only cached archive without rewriting it', {timeout:90000},async t=>{
 const original=process.env.TMPDIR,root=await mkdtemp(join(tmpdir(),'cloud-archive-cache-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const directory=join(root,'waitron-cloud-test-binaries');await mkdir(directory,{mode:0o700});const cached=join(directory,archiveName);
 await copyFile(seed,cached);await chmod(cached,0o444);
 process.env.TMPDIR=root;
 const results=await Promise.allSettled([startBackupStorage(),startBackupStorage()]);
 if(original===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=original;
 for(const [index,result] of results.entries())if(result.status==='rejected')t.diagnostic('storage startup '+index+' rejected: '+inspect(result.reason,{depth:8}));
 for(const result of results)if(result.status==='fulfilled')await result.value.stop();
 assert.equal(results.filter(r=>r.status==='fulfilled').length,2,'both fixtures must use the existing read-only archive');
});

// A cold cache must also be shareable while two genuine verified downloads complete.
test('concurrent cold-cache downloads publish a complete archive before either fixture extracts it', {timeout:90000},async t=>{
 const {createHash}=await import('node:crypto');
 const pins={'darwin-arm64':['darwin_arm64','faa194e72a346755dc4404288b0561eb3c260351702901d8363024d5099bdd7d'],'linux-arm64':['linux_arm64','557e92c38c5c7d180748eb8e2b2b45e426f8e5282a4caca8e098a90d09f03a07'],'linux-x64':['linux_amd64','4a7d108384d044d95212d1342cdda9533fa55842c1c9b41f606ca3c8a9561124']};
 const [name,digest]=pins[process.platform+'-'+process.arch],bytes=await readFile(seed);
 assert.equal(createHash('sha256').update(bytes).digest('hex'),digest);
 const root=await mkdtemp(join(tmpdir(),'cloud-cold-cache-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const link = fs.link;
 const secondReady = Promise.withResolvers(), firstPublished = Promise.withResolvers();
 let firstInode, publishers = 0;
 const publish = t.mock.method(fs, 'link', async (source, destination) => {
  if (++publishers === 1) {
   await secondReady.promise;
   try {
    await link(source, destination);
    firstInode = (await stat(destination)).ino;
   } finally { firstPublished.resolve(); }
   return;
  }
  secondReady.resolve();
  await firstPublished.promise;
  return link(source, destination);
 });
 syncBuiltinESMExports();
 const original=process.env.TMPDIR,fetchOriginal=globalThis.fetch;let requests=0,release;const bothDownloads=new Promise(resolve=>release=resolve);process.env.TMPDIR=root;
 globalThis.fetch=async url=>{assert.equal(url,'https://github.com/seaweedfs/seaweedfs/releases/download/4.48/'+name+'.tar.gz');requests++;if(requests===2)release();await bothDownloads;return new Response(bytes);};
 const start = () => startBackupStorage().finally(secondReady.resolve);
 let results;try{results=await Promise.allSettled([start(),start()]);}
 finally {
  globalThis.fetch=fetchOriginal;
  if (original===undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR=original;
  publish.mock.restore();
  syncBuiltinESMExports();
 }
 for(const [index,result] of results.entries())if(result.status==='rejected')t.diagnostic('storage startup '+index+' rejected: '+inspect(result.reason,{depth:8}));
 const fixtures = results.filter(result => result.status === 'fulfilled').map(result => result.value);
 try {
  assert.equal(fixtures.length, 2, 'both downloads must start the real store');
  assert.equal(publishers, 2, 'both publishers must attempt to install the executable');
  const executable = await executableIdentity(fixtures[0]);
  assert.equal(executable.ino, firstInode, 'a second publisher must preserve the first executable');
  assert.deepEqual(executable, await executableIdentity(fixtures[1]));
 } finally {
  await Promise.all(fixtures.map(fixture => fixture.stop()));
 }
 assert.equal(requests,2);
 assert.equal(createHash('sha256').update(await readFile(join(root,'waitron-cloud-test-binaries',archiveName))).digest('hex'),digest);
});
