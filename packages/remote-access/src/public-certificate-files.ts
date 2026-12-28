import {createHash} from 'node:crypto';
import {readdir,rm} from 'node:fs/promises';
import {join} from 'node:path';

// The generated address keeps the venue's base file even while the preferred name changes.
// Hash additional names because a hostname plus the venue ID can exceed the filesystem limit.
export const certificateSuffix=(name?:string)=>name?'.'+createHash('sha256').update(name).digest('hex'):'';

export async function removeUnusedCertificates(directory:string,id:string,additional:string[],layout:'gateway'|'worker'|'test-cloud'='gateway'){
 const keep=new Set(additional.map(name=>id+certificateSuffix(name)));
 for(const file of await readdir(directory)){
  if(!file.startsWith(id+'.'))continue;
  const match=/^([a-f0-9]{64})(\.pem|\.csr)?$/.exec(file.slice(id.length+1));
  if(!match||keep.has(id+'.'+match[1]))continue;
  const extension=match[2];
  if(layout==='test-cloud'){
   if(!extension)await rm(join(directory,file),{recursive:true,force:true});
  }else if(extension==='.pem'||(layout==='worker'&&extension==='.csr')){
   await rm(join(directory,file),{force:true});
  }
 }
}
