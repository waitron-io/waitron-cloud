import {createCipheriv, createDecipheriv, randomBytes, scrypt} from 'node:crypto';
import {open} from 'node:fs/promises';
import {buffer} from 'node:stream/consumers';
import {pipeline} from 'node:stream/promises';
import {PassThrough} from 'node:stream';
import {createGunzip} from 'node:zlib';
import type {ReplayableObject} from './object-transfer.ts';

// Small pieces make a large copy several times slower to prepare.
const pieceBytes = 1024 ** 2;

function invalid():never { throw new Error('backup.restore_key_unavailable'); }

function copyKey(bytes:Buffer) {
  const {version,masterKeyId,masterKeyDay,keyNumber,salt,key} = JSON.parse(bytes.toString());
  function decode(value:unknown,size:number) {
    if(typeof value !== 'string') invalid();
    const decoded = Buffer.from(value,'base64url');
    if(decoded.length !== size || decoded.toString('base64url') !== value) invalid();
    return decoded;
  }
  if(version !== 1 || typeof masterKeyId !== 'string' || !/^[0-9a-f]{16}$/.test(masterKeyId) ||
    typeof masterKeyDay !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(masterKeyDay) ||
    !Number.isFinite(Date.parse(masterKeyDay)) || new Date(masterKeyDay).toISOString().slice(0,10) !== masterKeyDay ||
    !Number.isInteger(keyNumber) || keyNumber < 1 || keyNumber > 0xffffffff) invalid();
  const number = Buffer.alloc(4);
  number.writeUInt32BE(keyNumber);
  const header = Buffer.concat([Buffer.from('WBK1\x02'),Buffer.from(masterKeyId,'hex'),number,
    Buffer.from(masterKeyDay),decode(salt,16),randomBytes(12)]);
  return {header,key:decode(key,32)};
}

async function readKey(stream:AsyncIterable<Buffer>) {
  const input = stream[Symbol.asyncIterator]();
  let pending:Buffer = Buffer.alloc(0), remaining = 2 ** 32;
  async function take(size:number,skip=false) {
    if(size > remaining) invalid();
    remaining -= size;
    const result = Buffer.alloc(skip ? 0 : size);
    for(let offset=0;offset<size;){
      if(!pending.length){
        const chunk = await input.next();
        if(chunk.done) invalid();
        pending = chunk.value;
      }
      const n = Math.min(size-offset,pending.length);
      if(!skip) pending.copy(result,offset,0,n);
      pending = pending.subarray(n);
      offset += n;
    }
    return result;
  }
  const header = await take(9), count = header.readUInt32LE(5);
  if(!header.subarray(0,5).equals(Buffer.from('WBA1\x01')) || count > 4096) invalid();
  let record:Buffer|undefined;
  for(let i=0;i<count;i++){
    const length = (await take(4)).readUInt32LE();
    if(length > 4096) invalid();
    const name = (await take(length)).toString();
    const size = Number((await take(8)).readBigUInt64LE());
    if(name !== 'restore-key.json') await take(size,true);
    else {
      if(record || size > 16384) invalid();
      record = await take(size);
    }
  }
  if(!record || pending.length || !(await input.next()).done) invalid();
  return copyKey(record);
}

// Only the private, immutable stage is replayed. Authenticate before expanding or interpreting entries.
export async function exportBackup(source:ReplayableObject,password:string,file:string,signal:AbortSignal){
  if(source.receipt.size <= 49) invalid();
  const prefix = await buffer(source.open({offset:0,length:49}));
  if(!prefix.subarray(0,5).equals(Buffer.from('WBK1\x01'))) invalid();
  const secret = await new Promise<Buffer>((resolve,reject)=>scrypt(password,prefix.subarray(5,21),32,
    {N:131072,r:8,p:1,maxmem:256*1024**2},(err,key)=>err ? reject(err) : resolve(key)));
  const body = ()=>source.open({offset:49,length:source.receipt.size-49,pieceBytes});
  const decrypt = ()=>createDecipheriv('aes-256-gcm',secret,prefix.subarray(21,33))
    .setAAD(prefix.subarray(0,33)).setAuthTag(prefix.subarray(33));
  try {
    let magic = '';
    const {header,key} = await (async ()=>{
      try {
        await pipeline(body(),decrypt(),async chunks=>{
          for await(const chunk of chunks) if(magic.length<4) magic += chunk.toString('hex',0,2-magic.length/2);
        },{signal});
        return await pipeline(body(),decrypt(),magic === '1f8b' ? createGunzip({chunkSize:pieceBytes}) : new PassThrough(),readKey,{signal});
      } catch(error) {
        signal.throwIfAborted();
        if(error instanceof Error && 'errno' in error && 'syscall' in error)throw error;
        invalid();
      }
    })();
    const seal = createCipheriv('aes-256-gcm',key,header.subarray(43)).setAAD(header);
    key.fill(0);
    const output = await open(file,'wx',0o600);
    try {
      await output.writeFile(Buffer.concat([header,Buffer.alloc(16)]));
      await pipeline(body(),decrypt(),seal,async chunks=>{
        for await(const chunk of chunks) await output.writeFile(chunk);
      },{signal});
      if((await output.write(seal.getAuthTag(),0,16,55)).bytesWritten !== 16) throw new Error('backup.unavailable');
    } finally { await output.close(); }
  } finally { secret.fill(0); }
}
