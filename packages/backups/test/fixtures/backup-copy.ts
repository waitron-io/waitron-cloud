import {createCipheriv,randomBytes,scryptSync} from 'node:crypto';
import {gzipSync} from 'node:zlib';
const password = 'synthetic venue passphrase';
const key = randomBytes(32), salt = randomBytes(16);
const record = JSON.stringify({version:1, masterKeyId:'0011223344556677', masterKeyDay:'2026-12-24',
  keyNumber:17, salt:salt.toString('base64url'), key:key.toString('base64url')});
const venueSalt = randomBytes(16);
function copy(records:string[]=[record], compressed=true, secret=password) {
  const venueKey = scryptSync(secret, venueSalt, 32, {N:131072, maxmem:256*1024**2});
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
export {copy,password,key,salt,record};
