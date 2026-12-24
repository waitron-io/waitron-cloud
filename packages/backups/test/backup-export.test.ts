import assert from 'node:assert/strict';
import {createDecipheriv, randomBytes} from 'node:crypto';
import {mkdtemp, readFile, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {bufferObject} from '../src/object-transfer.ts';

import {copy,password,key,salt,record} from './fixtures/backup-copy.ts';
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
  const disk=bufferObject(source);
  const io=Object.assign(new Error('read failed'),{code:'EIO',errno:-5,syscall:'read'});
  await assert.rejects(exportBackup({...disk,open:range=>{
    if(range?.offset)throw io;
    return disk.open(range);
  }},password,join(root,'output'),new AbortController().signal),{code:'EIO'});
  const damaged = Buffer.from(source);
  damaged[33] = damaged[33]! ^ 1;
  for(const bytes of [damaged,source.subarray(0,-1),copy([]).source,copy([record,record]).source,copy(['{}'],false).source,
    copy([record.replace('2026-12-24','2026-02-30')]).source]){
    await assert.rejects(exportBackup(bufferObject(bytes),password,join(root,'output'),new AbortController().signal),
      /backup.restore_key_unavailable/);
    assert.deepEqual(await readdir(root),[]);
  }
});
