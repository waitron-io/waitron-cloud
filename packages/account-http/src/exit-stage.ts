import {lstat,rm} from 'node:fs/promises';
import {join} from 'node:path';

export const exitStageBusy=73;

export async function exitWorkerArgs(directory:string,args:string[]){
 const info=await lstat(directory);
 if(!info.isDirectory()||(info.mode&0o077))throw Error('test_cloud.exit_stage');
 // A directory lock survives exec and belongs to the worker until the process exits.
 return ['--nonblock','--no-fork','--conflict-exit-code',String(exitStageBusy),'--',directory,process.execPath,...args];
}

export async function openExitStage(directory:string|undefined,locked:string|undefined,enabled=false){
 if(directory===undefined)return undefined;
 if(locked!=='1')throw Error('test_cloud.exit_stage');
 await rm(join(directory,'exit-download'),{force:true,recursive:true});
 return {stageRoot:directory,enabled};
}
