import {createHash} from 'node:crypto';
import {readdir,rm} from 'node:fs/promises';
import {join} from 'node:path';

// The generated address keeps the venue's base file even while the preferred name changes.
// Hash additional names because a hostname plus the venue ID can exceed the filesystem limit.
export const certificateSuffix=(name?:string)=>name?'.'+createHash('sha256').update(name).digest('hex'):'';

export async function removeUnusedCertificates(directory:string,id:string,additional:string[]){
 const keep=new Set(additional.map(name=>id+certificateSuffix(name)+'.pem'));
 for(const file of await readdir(directory)){
  if(file.startsWith(id+'.')&&/^[a-f0-9]{64}\.pem$/.test(file.slice(id.length+1))&&!keep.has(file))
   await rm(join(directory,file),{force:true});
 }
}
