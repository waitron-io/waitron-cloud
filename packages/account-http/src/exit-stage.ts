import {lstat,mkdir,readdir,rm} from 'node:fs/promises';
import {join} from 'node:path';

export const exitStageBusy=73;

export async function exitWorkerArgs(directory:string,args:string[]){
 // A fresh volume holds no private folder yet.
 await mkdir(directory,{mode:0o700}).catch(error=>{if(error.code!=='EEXIST')throw error;});
 const info=await lstat(directory);
 if(!info.isDirectory()||(info.mode&0o077))throw Error('test_cloud.exit_stage');
 // A directory lock survives exec and belongs to the worker until the process exits.
 return ['--nonblock','--no-fork','--conflict-exit-code',String(exitStageBusy),'--',directory,process.execPath,...args];
}

export async function openExitStage(directory:string|undefined,locked:string|undefined,enabled=false){
 if(directory===undefined)return undefined;
 if(locked!=='1')throw Error('test_cloud.exit_stage');
 // A killed server leaves its copies on disk. Call this before listening, so that none is still in use.
 for(const name of await readdir(directory))
  if(name==='exit-download'||name.startsWith('cloud-backup-object-'))await rm(join(directory,name),{force:true,recursive:true});
 return {stageRoot:directory,enabled};
}
