import assert from 'node:assert/strict';
import {chmod,mkdir,mkdtemp,rm,stat,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test,type TestContext} from 'node:test';
import {exitWorkerArgs,openExitStage} from '../src/exit-stage.ts';

async function folder(t:TestContext){
 const root=await mkdtemp(join(tmpdir(),'cloud-stage-'));
 t.after(()=>rm(root,{force:true,recursive:true}));return root;
}
test('the start creates a missing private folder and still refuses one that others can read',async t=>{
 const work=join(await folder(t),'work');
 await exitWorkerArgs(work,[]);
 assert.equal((await stat(work)).mode&0o777,0o700);
 await writeFile(join(work,'kept'),'');
 await exitWorkerArgs(work,[]);
 await stat(join(work,'kept'));
 await chmod(work,0o755);
 await assert.rejects(exitWorkerArgs(work,[]),/test_cloud.exit_stage/);
 assert.equal((await stat(work)).mode&0o777,0o755);
 await assert.rejects(exitWorkerArgs(join(work,'no-volume','work'),[]),{code:'ENOENT'});
});
test('the start removes copies a killed server left and nothing else',async t=>{
 const work=await folder(t),left=['exit-download','cloud-backup-object-Ab12Cd','cloud-backup-object-Ef34Gh'],kept=['other-work','my-cloud-backup-object-Ab12Cd'];
 for(const name of [...left,...kept]){await mkdir(join(work,name));await writeFile(join(work,name,'object'),'bytes');}
 await assert.rejects(openExitStage(work,undefined),/test_cloud.exit_stage/);
 for(const name of left)await stat(join(work,name,'object'));
 await openExitStage(work,'1');
 for(const name of left)await assert.rejects(stat(join(work,name)),{code:'ENOENT'});
 for(const name of kept)await stat(join(work,name,'object'));
});
