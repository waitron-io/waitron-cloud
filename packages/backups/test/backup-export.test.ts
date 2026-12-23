import assert from 'node:assert/strict';
import {createCipheriv, createDecipheriv, randomBytes, scryptSync} from 'node:crypto';
import {mkdtemp, readFile, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {gzipSync} from 'node:zlib';
import {bufferObject} from '../src/object-transfer.ts';

const password = 'synthetic venue passphrase';
const key = randomBytes(32), salt = randomBytes(16);
const record = JSON.stringify({version:1, masterKeyId:'0011223344556677', masterKeyDay:'2026-12-24',
  keyNumber:17, salt:salt.toString('base64url'), key:key.toString('base64url')});
const venueSalt = randomBytes(16);
const venueKey = scryptSync(password, venueSalt, 32, {N:131072, maxmem:256*1024**2});
function copy(records:string[], compressed=true) {
  function entry(name:string, bytes:Buffer) {
    const length = Buffer.alloc(8);
    length.writeBigUInt64LE(BigInt(bytes.length));
    return Buffer.concat([Buffer.from([name.length,0,0,0]), Buffer.from(name), length, bytes]);
  }
  const raw = Buffer.concat([Buffer.from('WBA1\x01'), Buffer.from([1+records.length,0,0,0]),
    entry('db.dump',randomBytes(131072)), ...records.map(value=>entry('restore-key.json',Buffer.from(value)))]);
  const archive = compressed ? gzipSync(raw) : raw;
  const prefix = Buffer.concat([Buffer.from('WBK1\x01'),venueSalt,randomBytes(12)]);
  const cipher = createCipheriv('aes-256-gcm',venueKey,prefix.subarray(21)).setAAD(prefix);
  const bytes = Buffer.concat([cipher.update(archive),cipher.final()]);
  return {archive, source:Buffer.concat([prefix,cipher.getAuthTag(),bytes])};
}
function open(bytes:Buffer, using=key) {
  const cipher = createDecipheriv('aes-256-gcm',using,bytes.subarray(43,55));
  cipher.setAAD(bytes.subarray(0,55)).setAuthTag(bytes.subarray(55,71));
  return Buffer.concat([cipher.update(bytes.subarray(71)),cipher.final()]);
}

test('each export opens with the copy key and preserves the exact compressed archive', async t=>{
  const {exportBackup} = await import('../src/backup-export.ts');
  const root = await mkdtemp(join(tmpdir(),'backup-export-'));
  t.after(()=>rm(root,{recursive:true}));
  const {source,archive} = copy([record]);
  const exports:Buffer[] = [];
  for(const name of ['first','second']){
    const file = join(root,name);
    await exportBackup(bufferObject(source),password,file,new AbortController().signal);
    const bytes = await readFile(file);
    assert.deepEqual(bytes.subarray(0,43),Buffer.concat([Buffer.from('WBK1\x02'),Buffer.from('0011223344556677','hex'),
      Buffer.from([0,0,0,17]),Buffer.from('2026-12-24'),salt]));
    assert.deepEqual(open(bytes),archive);
    assert.throws(()=>open(bytes,randomBytes(32)));
    assert.throws(()=>open(bytes.subarray(0,-1)));
    exports.push(bytes.subarray(43,55));
  }
  assert.notDeepEqual(exports[0],exports[1]);
});

test('bad authentication or an ambiguous or absent key leaves no download',async t=>{
  const {exportBackup} = await import('../src/backup-export.ts');
  const root = await mkdtemp(join(tmpdir(),'backup-export-'));
  t.after(()=>rm(root,{recursive:true}));
  const {source} = copy([record],false);
  await assert.rejects(exportBackup(bufferObject(source),'wrong',join(root,'output'),new AbortController().signal),
    /backup.restore_key_unavailable/);
  const damaged = Buffer.from(source);
  damaged[33] = damaged[33]! ^ 1;
  for(const bytes of [damaged,source.subarray(0,-1),copy([]).source,copy([record,record]).source,copy(['{}'],false).source]){
    await assert.rejects(exportBackup(bufferObject(bytes),password,join(root,'output'),new AbortController().signal),
      /backup.restore_key_unavailable/);
    assert.deepEqual(await readdir(root),[]);
  }
});
