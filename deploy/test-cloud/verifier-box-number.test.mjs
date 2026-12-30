import assert from 'node:assert/strict';
import test from 'node:test';
import {spawn,execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {randomBytes,randomUUID} from 'node:crypto';
import {backupVerificationRequestDigest} from '../../packages/backups/src/verification-protocol.ts';
import {bufferObject} from '../../packages/backups/src/object-transfer.ts';
import {createBoundContainerWaitronVerifier} from '../../packages/backups/src/bound-container-verifier.ts';
// The image is a build of the target the backup worker reads, never of the older target.json.
const image=process.env.TEST_CLOUD_WORKER_VERIFIER_IMAGE;
const read=async path=>readFile(new URL(path,import.meta.url),'utf8');
const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8',timeout:60000,stdio:['ignore','pipe','pipe']}).trim();
// The installation opened in this minute is named 0FY3V.
const openedAt='2026-12-29T18:03:00.000Z';
const prefixed={seriesCode:'B2-S',fullSeriesCode:'B2-F',correctiveSeriesCode:'B2-SR',fullCorrectiveSeriesCode:'B2-FR'};
const plain={seriesCode:'S',fullSeriesCode:'F',correctiveSeriesCode:'SR',fullCorrectiveSeriesCode:'FR'};

// Makes one venue inside the checker's own Waitron, sells once, and returns its encrypted backup.
async function capture(t,sale){
 const id=docker('create','--network','none','--memory','1024m','--memory-swap','1024m','--read-only','--cap-drop','ALL','--security-opt','no-new-privileges','--user','1000:1000','--pids-limit','128','--tmpfs','/tmp:rw,noexec,nosuid,nodev,size=512m,mode=1777','--entrypoint','node','-i',image,'--import','/waitron/apps/server/node_modules/tsx/dist/loader.mjs','--input-type=module','-e',await read('test-fixtures/snapshot-archive.mjs'));
 t.after(()=>docker('rm','-f','-v',id));
 const secret=randomBytes(32).toString('base64url');
 const captured=await new Promise((resolve,reject)=>{
  const child=spawn('docker',['start','-ai',id],{stdio:['pipe','pipe','pipe']});let out='',problem='';
  const timer=setTimeout(()=>child.kill('SIGKILL'),180000);
  child.stdout.on('data',part=>out+=part);child.stderr.on('data',part=>problem+=part);child.once('error',reject);
  child.once('close',code=>{clearTimeout(timer);code===0?resolve(JSON.parse(out.trim().split('\n').at(-1))):reject(Error('fixture capture failed '+(/fixture-error:[\w:.]+/.exec(problem)?.[0]??'')));});
  child.stdin.end(JSON.stringify({recoveryKey:secret,sale:{openedAt,...sale}}));
 });
 return {...captured,secret};
}
async function check(t,{archive,metadata,secret}){
 // This Waitron needs over 256 MiB free to unpack a copy, more than the in-memory scratch allows.
 const owner='cloud-box-number-'+randomUUID(),scope=randomUUID();
 docker('volume','create','--opt','type=tmpfs','--opt','device=tmpfs','--opt','o=size=1g,uid=1000,gid=1000,mode=0700',owner);
 t.after(()=>docker('volume','rm',owner));
 const controller={scope,scratchVolume:owner,reclaim:async()=>{},create:async(args,request)=>docker('create','--label','cloud.backup-verifier.owner='+owner,'--label','cloud.backup-verifier.scope='+scope,'--label','cloud.backup-verifier.token='+request.attempt.childToken,'--label','cloud.backup-verifier.claim='+request.attempt.claimId,'--label','cloud.backup-verifier.request='+backupVerificationRequestDigest(request),'--label','cloud.backup-verifier.deadline='+Date.parse(request.attempt.deadline),...args),remove:async id=>{docker('rm','-f',id);}};
 const object=bufferObject(Buffer.from(archive,'base64')),vector=JSON.parse(await read('../../packages/backups/test/fixtures/verification-vector.json'));
 const verify=await createBoundContainerWaitronVerifier({image,owner,controller});
 const {result}=await verify(object,{version:1,reference:'key-1',secret},{...vector,target:JSON.parse(await read('../backup-verifier/amazon-test-target.json')),sourceNodeId:metadata.sourceNodeId,capturedAt:metadata.manifest.createdAt,archive:{...vector.archive,sha256:object.receipt.digest,bytes:object.receipt.size,modules:metadata.manifest.modules},verifierImage:'local.waitron-verifier@'+image,attempt:{...vector.attempt,controllerScope:scope,childToken:randomUUID(),deadline:new Date(Date.now()+240000).toISOString()}},new AbortController().signal);
 return result;
}
for(const {name,sale,record,status} of [
 {name:'a backup whose records file B2-0FY3V verifies',sale:{codes:prefixed},record:{invoice:'B2-S-0FY3V/1',filed:'B2-0FY3V'},status:'passed'},
 {name:'a backup of a venue without letters verifies',sale:{codes:plain},record:{invoice:'S-0FY3V/1',filed:'0FY3V'},status:'passed'},
 {name:'a backup whose record files a number with other letters is refused',sale:{codes:prefixed,filed:'B3-0FY3V'},record:{invoice:'B2-S-0FY3V/1',filed:'B3-0FY3V'},status:'invalid'},
 {name:'a backup whose record lacks the letters of its venue is refused',sale:{codes:prefixed,filed:'0FY3V'},record:{invoice:'B2-S-0FY3V/1',filed:'0FY3V'},status:'invalid'},
])test(name,{skip:!image,timeout:480000},async t=>{
 const captured=await capture(t,sale);
 assert.deepEqual(captured.records,[{...record,stored:'0FY3V'}]);
 const result=await check(t,captured);
 assert.equal(result.status,status,result.reason);
});
