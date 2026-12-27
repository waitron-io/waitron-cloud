// The storage code under exactly the rights that deploy/aws declares, against an imitation that applies them.
import assert from 'node:assert/strict';
import {after,before,test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {Agent,request} from 'node:https';
import {S3Client,DeleteObjectCommand,GetObjectCommand,ListObjectsV2Command,PutObjectCommand} from '@aws-sdk/client-s3';
import {AssumeRoleCommand,STSClient} from '@aws-sdk/client-sts';
import {database} from '../../account-http/test/fixtures.ts';
import {BackupCatalogue} from '../src/catalogue.ts';
import {BackupObjects,receipt,RestoreRole,type StorageCredentials} from '../src/storage.ts';
import {recoveryFixture} from './fixtures/recovery-v2.ts';
import {amazon,arn,region,withAwsSettings,type Right} from './fixtures/amazon.ts';
const API='waitron-es-a-api',RESTORE='waitron-es-a-restore',declaredBucket='waitron-es-snapshot-333333333333-eu-south-2';
const setup=readFileSync(new URL('../../../deploy/aws/modules/workload-permissions/tests/custody.tftest.hcl',import.meta.url),'utf8').split('run "account_server_and_restore_role"')[1]!;
/** The nth list of rights that the set-up's own test compares with what it declares. */
const declared=(nth:number)=>{
 const text=setup.split('== [for st in [')[nth]!.split('] : jsonencode(st)]')[0]!.trim().replace(/,$/,'');
 return JSON.parse('['+text.replace(/"?([\w:-]+)"? = /g,'"$1": ')+']') as Right[];
};
const server=declared(1),restore=declared(2),key={accessKeyId:'SERVER',secretAccessKey:'secret'};
let db:Awaited<ReturnType<typeof database>>,fake:Awaited<ReturnType<typeof amazon>>;
before(async()=>{db=await database();fake=await amazon();fake.keys.set(key.accessKeyId,{role:API,ends:Infinity});});
after(async()=>{await fake?.close();await db?.close();});
function rights(bucket:string,without?:string){
 const at=(list:Right[])=>JSON.parse(JSON.stringify(list).replaceAll(declaredBucket,bucket)) as Right[];
 fake.roles.set(API,{trust:{subject:'api'},rights:at(server).filter(right=>right.Sid!==without)});
 fake.roles.set(RESTORE,{trust:{principal:arn(API)},rights:at(restore)});
}
async function attempts(credentials:StorageCredentials,bucket:string){
 const client=new S3Client({endpoint:fake.endpoint,region,credentials,forcePathStyle:true,maxAttempts:1,requestHandler:{httpsAgent:new Agent({ca:fake.ca})}});
 const finished={Bucket:bucket,Key:'snapshots/two'},answers:Record<string,string>={};
 try{
  for(const [name,command] of Object.entries({
   'read any copy':new GetObjectCommand(finished),
   'replace a copy, asking for a free name':new PutObjectCommand({...finished,Body:'bad',IfNoneMatch:'*'}),
   'replace a copy, not asking':new PutObjectCommand({...finished,Body:'bad'}),
   'store a new file':new PutObjectCommand({Bucket:bucket,Key:'snapshots/new',Body:'new',IfNoneMatch:'*'}),
   'hide a copy':new DeleteObjectCommand(finished),
   'hide an upload':new DeleteObjectCommand({Bucket:bucket,Key:'incoming/one'}),
   'destroy one version':new DeleteObjectCommand({...finished,VersionId:'v1'}),
   list:new ListObjectsV2Command({Bucket:bucket}),
  }))answers[name]=await client.send(command as GetObjectCommand).then(()=>'yes',(error:Error)=>error.name);
 }finally{client.destroy();}
 return answers;
}
const readsOnly={'read any copy':'yes','replace a copy, asking for a free name':'AccessDenied','replace a copy, not asking':'AccessDenied','store a new file':'AccessDenied','hide a copy':'AccessDenied','hide an upload':'AccessDenied','destroy one version':'AccessDenied',list:'AccessDenied'};
test('a stolen account server reads every copy, and can replace, hide or destroy none',async()=>{
 rights('stolen');fake.files.set('stolen/snapshots/two',Buffer.from('copy'));
 assert.deepEqual(await attempts(key,'stolen'),{...readsOnly,'replace a copy, asking for a free name':'PreconditionFailed','store a new file':'yes','hide an upload':'yes'});
 // The thief leaves out the rule that names one file.
 const sts=new STSClient({region,endpoint:fake.endpoint,credentials:key,requestHandler:{httpsAgent:new Agent({ca:fake.ca})}});
 try{
  const wide=(await sts.send(new AssumeRoleCommand({RoleArn:arn(RESTORE),RoleSessionName:'thief',DurationSeconds:3600}))).Credentials!;
  assert.deepEqual(await attempts({accessKeyId:wide.AccessKeyId!,secretAccessKey:wide.SecretAccessKey!,sessionToken:wide.SessionToken},'stolen'),readsOnly);
 }finally{sts.destroy();}
});
test('only the account server is given a restore key, and it opens the one copy',async()=>{
 rights('named');for(const name of ['one','two'])fake.files.set('named/snapshots/'+name,Buffer.from(name));
 fake.roles.set('waitron-es-a-portal',{trust:{subject:'portal'},rights:[]});fake.keys.set('PORTAL',{role:'waitron-es-a-portal',ends:Infinity});
 const place={endpoint:fake.endpoint,region,bucket:'named'};
 const ask=(accessKeyId:string)=>withAwsSettings({AWS_ENDPOINT_URL_STS:fake.endpoint},()=>new RestoreRole(arn(RESTORE),{...key,accessKeyId}).grant(place,{kind:'restore',bucket:'named',scope:'snapshots/one'},fake.ca));
 await assert.rejects(ask('PORTAL'),{name:'AccessDenied'});
 const box=new BackupObjects(place,(await ask('SERVER')).credentials,fake.ca);
 try{assert.equal((await box.read('snapshots/one')).toString(),'one');await assert.rejects(box.read('snapshots/two'),{name:'AccessDenied'});}
 finally{box.close();}
});
async function storeCopies(without?:string){
 const f=await recoveryFixture(db),id=f.installed.installationId,bucket=(await db.pool.query("UPDATE backup_locations SET endpoint=$2,region=$3 WHERE venue_id=$1 RETURNING bucket",[f.installed.venueId,fake.endpoint,region])).rows[0].bucket as string;
 rights(bucket,without);
 const objects=new BackupObjects({endpoint:fake.endpoint,region,bucket},key,fake.ca),catalogue=new BackupCatalogue(db.pool,f.vault,()=>objects),failed:string[]=[];
 const attempt=async(name:string,work:()=>Promise<void>)=>{try{await work();}catch{failed.push(name);}};
 const reserve=async(text:string)=>{const capture=await catalogue.reserveCapture(id,randomUUID()),bytes=Buffer.from(text);return {capture,bytes,publish:()=>catalogue.publish(id,capture.id,{...receipt(bytes),capturedAt:new Date().toISOString(),retention:'daily',sourceNodeId:randomUUID(),modules:{core:1}})};};
 try{
  await attempt('upload and store',async()=>{
   const {capture,bytes,publish}=await reserve('first'),{uploadUrl}=await objects.signCaptureUpload(capture.incomingKey);
   assert.equal(await new Promise((resolve,reject)=>{const upload=request(uploadUrl,{method:'PUT',ca:fake.ca,headers:{'if-none-match':'*','content-length':bytes.length}},answer=>{answer.resume();resolve(answer.statusCode);});upload.on('error',reject);upload.end(bytes);}),200);
   await publish();assert.deepEqual(await objects.read('snapshots/'+capture.id),bytes);
  });
  await attempt('repeat after half a store',async()=>{
   const {capture,bytes,publish}=await reserve('second');for(const name of [capture.incomingKey,'snapshots/'+capture.id])fake.files.set(`${bucket}/${name}`,bytes);
   await publish();
  });
 }finally{objects.close();}
 return failed;
}
test('the account server stores copies under its declared rights and needs every one of them',async()=>{
 assert.deepEqual(await storeCopies(),[]);
 assert.deepEqual(server.map(right=>right.Sid),['StoreNewFiles','ReadFiles','HideUploads','FileEncryption']);
 for(const {Sid} of server)assert.notDeepEqual(await storeCopies(Sid),[],Sid);
});
