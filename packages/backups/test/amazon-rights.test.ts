// The storage code under exactly the rights that deploy/aws declares, against an imitation that applies them.
import assert from 'node:assert/strict';
import {after,before,test} from 'node:test';
import {generateKeyPairSync,randomUUID,sign} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {Agent} from 'node:https';
import {DeleteObjectCommand,GetObjectCommand,ListObjectsV2Command,PutObjectCommand,S3Client} from '@aws-sdk/client-s3';
import {AssumeRoleCommand,STSClient} from '@aws-sdk/client-sts';
import {createLeaseIssuer,encodeMachine,InstallationStore,type MachineAction} from '@waitron-cloud/registration';
import {createAccountApp} from '../../account-http/src/app.ts';
import {database} from '../../account-http/test/fixtures.ts';
import {BackupCatalogue} from '../src/catalogue.ts';
import {BackupObjects,receipt,RestoreRole,StreamRole} from '../src/storage.ts';
import {recoveryFixture} from './fixtures/recovery-v2.ts';
import {allowed,amazon,arn,attempts,everythingRefused,region,upload,withAwsSettings,type Right} from './fixtures/amazon.ts';
const API='waitron-es-a-api',RESTORE='waitron-es-a-restore',declaredBucket='waitron-es-snapshot-333333333333-eu-south-2';
const policy=readFileSync(new URL('../../../deploy/aws/modules/workload-permissions/tests/custody.tftest.hcl',import.meta.url),'utf8');
const setup=policy.split('run "account_server_and_restore_role"')[1]!;
/** The nth list of rights that the set-up's own test compares with what it declares. */
const declared=(nth:number)=>{
 const text=(nth===0?policy.split('"backup-worker" = [for st in [')[1]!:setup.split('== [for st in [')[nth]!).split('] : jsonencode(st)]')[0]!.trim().replace(/,$/,'');
 return JSON.parse('['+text.replace(/"?([\w:/-]+)"? = /g,'"$1": ')+']') as Right[];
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
const readsOnly={...everythingRefused,'read copy one':'yes','read copy two':'yes'};
test('a stolen account server reads every copy, and can replace, hide or destroy none',async()=>{
 rights('stolen');for(const name of ['one','two'])fake.files.set('stolen/snapshots/'+name,Buffer.from(name));
 assert.deepEqual(await attempts(fake,key,'stolen'),{...readsOnly,'replace a copy, asking for a free name':'PreconditionFailed','store a new file, asking for a free name':'yes','hide an upload':'yes'});
 const storage=new BackupObjects({endpoint:fake.endpoint,region,bucket:'stolen'},key,fake.ca);
 try{assert.ok(await storage.newestUpload('snapshots/'));}
 finally{storage.close();}
 // The thief leaves out the rule that names one file.
 const sts=new STSClient({region,endpoint:fake.endpoint,credentials:key,requestHandler:{httpsAgent:new Agent({ca:fake.ca})}});
 try{
  const wide=(await sts.send(new AssumeRoleCommand({RoleArn:arn(RESTORE),RoleSessionName:'thief',DurationSeconds:3600}))).Credentials!;
  assert.deepEqual(await attempts(fake,{accessKeyId:wide.AccessKeyId!,secretAccessKey:wide.SecretAccessKey!,sessionToken:wide.SessionToken},'stolen'),readsOnly);
 }finally{sts.destroy();}
});
test('only the account server is given a restore key, and it opens the one copy',async()=>{
 rights('named');for(const name of ['one','two'])fake.files.set('named/snapshots/'+name,Buffer.from(name));
 fake.roles.set('waitron-es-a-portal',{trust:{subject:'portal'},rights:[]});fake.keys.set('PORTAL',{role:'waitron-es-a-portal',ends:Infinity});
 const place={endpoint:fake.endpoint,region,bucket:'named'};
 const ask=(accessKeyId:string)=>withAwsSettings({AWS_ENDPOINT_URL_STS:fake.endpoint},()=>new RestoreRole(arn(RESTORE),{...key,accessKeyId}).grant(place,{kind:'restore',bucket:'named',scope:'snapshots/one'},fake.ca));
 await assert.rejects(ask('PORTAL'),{name:'AccessDenied'});
 const {credentials}=await ask('SERVER');
 const box=new BackupObjects(place,credentials,fake.ca);
 try{assert.equal((await box.read('snapshots/one')).toString(),'one');await assert.rejects(box.read('snapshots/two'),{name:'AccessDenied'});}
 finally{box.close();}
 assert.deepEqual(await attempts(fake,credentials,'named'),{...everythingRefused,'read copy one':'yes'});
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
   assert.equal(await upload(uploadUrl,bytes,fake.ca),200);
   await publish();assert.deepEqual(await objects.read('snapshots/'+capture.id),bytes);
  });
  await attempt('repeat after half a store',async()=>{
   const {capture,bytes,publish}=await reserve('second');for(const name of [capture.incomingKey,'snapshots/'+capture.id])fake.files.set(`${bucket}/${name}`,bytes);
   await publish();
  });
 }finally{objects.close();}
 return failed;
}
test('the account server needs every storage right except listing to store copies',async()=>{
 assert.deepEqual(await storeCopies(),[]);
 assert.deepEqual(server.map(right=>right.Sid),['StoreNewFiles','MarkDaily','ReadFiles','ListSnapshots','HideUploads','FileEncryption']);
 for(const {Sid} of server)if(Sid!=='ListSnapshots')assert.notDeepEqual(await storeCopies(Sid),[],Sid);
});
/** The account server as a box meets it, with its storage in the imitation under the declared rights. */
async function boxAndServer(extra:Right[]=[]){
 const f=await recoveryFixture(db),id=f.installed.installationId,origin='https://cloud.example.test',box=generateKeyPairSync('ed25519');
 await db.pool.query('UPDATE installations SET public_key=$2 WHERE id=$1',[id,box.publicKey.export({type:'spki',format:'der'}).toString('base64url')]);
 const bucket=(await db.pool.query('UPDATE backup_locations SET endpoint=$2,region=$3 WHERE venue_id=$1 RETURNING bucket',[f.installed.venueId,fake.endpoint,region])).rows[0].bucket as string;
 rights(bucket);fake.roles.get(API)!.rights.push(...extra);
 const issuer=createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'));
 const objects=new BackupObjects({endpoint:fake.endpoint,region,bucket},key,fake.ca);let signLink=(name:string)=>objects.signCaptureUpload(name);
 const app=createAccountApp({pool:db.pool,outbox:db.outbox,config:{portalOrigin:origin,production:true,rateKey:db.rateKey,trustedProxyIps:[]},leaseIssuer:issuer,
  captures:{vault:f.vault,objects:()=>objects,signedUploadsOnly:true,signUpload:(_place,name)=>signLink(name),grant:async()=>{throw Error('not asked for');}}});
 const envelope=(action:MachineAction,operationId:string,lease:string,body:string)=>{
  const bytes=encodeMachine({origin,action,installationId:id,operationId,issuedAt:Date.now(),lease,body});
  return {payload:bytes.toString('base64url'),signature:sign(null,bytes,box.privateKey).toString('base64url')};
 };
 const lease=JSON.stringify((await new InstallationStore(db.pool,issuer,origin).execute('renew',envelope('renew',randomUUID(),'','{}'))).lease);
 return {bucket,signWith(work:typeof signLink){signLink=work;},close:()=>objects.close(),
  async ask(action:'backup-reserve'|'backup-publish',operationId:string,body:unknown){
   const answer=await app.request(`${origin}/api/installations/${action}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(envelope(action,operationId,lease,JSON.stringify(body)))},{incoming:{socket:{remoteAddress:'192.0.2.1'}}});
   return {status:answer.status,retryAfter:answer.headers.get('retry-after'),body:await answer.json()};
  }};
}
const tryAgain={status:503,retryAfter:'1',body:{error:'temporarily_unavailable'}};
for(const [name,extra,storageSays] of [
 ['under the declared rights',[],403],
 ['where storage says that the file is missing',[{Effect:'Allow',Action:'s3:ListBucket',Resource:'*'}],404],
] as [string,Right[],number][])test(`a box that publishes before its upload arrived is told to try again, ${name}`,async()=>{
 const {bucket,ask,close}=await boxAndServer(extra),id=randomUUID(),bytes=Buffer.from('late');
 try{
  const reserved=await ask('backup-reserve',id,{upload:'presigned-put-v1'});assert.equal(reserved.status,200,JSON.stringify(reserved.body));
  const metadata={...receipt(bytes),capturedAt:new Date().toISOString(),retention:'daily',sourceNodeId:randomUUID(),modules:{core:1}};
  fake.answers.length=0;
  assert.deepEqual(await ask('backup-publish',id,metadata),tryAgain);
  assert.deepEqual(fake.answers,[`GET ${bucket}/incoming/${id} ${storageSays}`]);
  assert.equal(await upload(reserved.body.uploadUrl,bytes,fake.ca),200);
  assert.equal((await ask('backup-publish',id,metadata)).status,200);
 }finally{close();}
});
test('a box is told to try again when the server cannot renew its own key for an upload link',async()=>{
 const {ask,signWith,bucket,close}=await boxAndServer(),id=randomUUID(),life=fake.life;
 try{
  await withAwsSettings(fake.signInAs(API,'api'),async()=>{
   fake.life=240;const own=new S3Client({region}).config.credentials;await own();
   const objects=new BackupObjects({endpoint:fake.endpoint,region,bucket},own,fake.ca);
   signWith(name=>objects.signCaptureUpload(name));
   try{
    fake.roles.get(API)!.trust={subject:'somebody else'};
    assert.deepEqual(await ask('backup-reserve',id,{upload:'presigned-put-v1'}),tryAgain);
    fake.roles.get(API)!.trust={subject:'api'};fake.life=3600;
    assert.equal((await ask('backup-reserve',id,{upload:'presigned-put-v1'})).status,200);
   }finally{objects.close();}
  });
 }finally{fake.life=life;close();}
});

test('live copy sessions last fifteen minutes and separate writing, observation and recovery by venue',async()=>{
 const role='waitron-es-a-stream',bucket='waitron-es-stream-333333333333-eu-south-2';
 const place={endpoint:fake.endpoint,region,bucket},venue=randomUUID(),prefix='streams/'+venue+'/';
 const other='streams/'+randomUUID()+'/';
 fake.roles.set(role,{trust:{principal:arn(API)},rights:declared(3)});
 const issuer=new StreamRole(arn(role),key);
 for(const access of ['writer','pointer','recovery'] as const){
  const before=Date.now();
  const issued=await withAwsSettings({AWS_ENDPOINT_URL_STS:fake.endpoint},()=>issuer.grant(place,venue,access,fake.ca));
  assert.equal(fake.asked.at(-1)?.seconds,900);
  assert.equal(issued.credentials.sessionToken,'t');
  assert.ok(Date.parse(issued.expiresAt)>=before+900000&&Date.parse(issued.expiresAt)<=Date.now()+900000);
  const client=new S3Client({endpoint:fake.endpoint,region,credentials:issued.credentials,forcePathStyle:true,maxAttempts:1,requestHandler:{httpsAgent:new Agent({ca:fake.ca})}});
  const get=async(Key:string)=>(await client.send(new GetObjectCommand({Bucket:bucket,Key}))).Body!.transformToString();
  const put=(Key:string)=>client.send(new PutObjectCommand({Bucket:bucket,Key,Body:'data'}));
  const remove=(VersionId?:string)=>client.send(new DeleteObjectCommand({Bucket:bucket,Key:prefix+'base',VersionId}));
  const list=(Prefix:string)=>client.send(new ListObjectsV2Command({Bucket:bucket,Prefix}));
  const denied={name:'AccessDenied'};
  try{
   for(const name of [prefix+'current.json',prefix+'base',other+'current.json','snapshots/one'])fake.files.set(bucket+'/'+name,Buffer.from('copy'));
   assert.equal(await get(prefix+'current.json'),'copy');
   await assert.rejects(get(other+'current.json'),denied);
   await assert.rejects(get('snapshots/one'),denied);
   await assert.rejects(put(other+'base'),denied);
   await assert.rejects(remove('v1'),denied);
   await assert.rejects(list('streams/'),denied);
   if(access==='pointer'){
    await assert.rejects(get(prefix+'base'),denied);
    await assert.rejects(list(prefix),denied);
   }else{
    assert.equal(await get(prefix+'base'),'copy');
    await list(prefix);
   }
   if(access==='writer'){
    await put(prefix+'base');
    await remove();
   }else{
    await assert.rejects(put(prefix+'base'),denied);
    await assert.rejects(remove(),denied);
   }
  }finally{client.destroy();}
 }
 await withAwsSettings({AWS_ENDPOINT_URL_STS:fake.endpoint},()=>assert.rejects(issuer.grant(place,'*','writer',fake.ca),/backup.storage_scope/));
 await withAwsSettings({AWS_ENDPOINT_URL_STS:fake.endpoint},()=>assert.rejects(issuer.grant({...place,bucket:declaredBucket},venue,'writer',fake.ca),/backup.storage_scope/));
});

test('the Spanish listing distinguishes a missing weekly file from refused access',async()=>{
 // Each fixture resets verification policy, so create the verified file last.
 const other=await recoveryFixture(db);
 const f=await recoveryFixture(db),id=f.point.id,box=f.installed.installationId;
 const bucket=(await db.pool.query('UPDATE backup_locations SET endpoint=$2,region=$3 WHERE venue_id=$1 RETURNING bucket',[f.installed.venueId,fake.endpoint,region])).rows[0].bucket;
 const storage=new BackupObjects({endpoint:fake.endpoint,region,bucket},key,fake.ca);
 const catalogue=new BackupCatalogue(db.pool,f.vault,()=>storage);
 try{
  rights(bucket);
  await db.pool.query('UPDATE backup_points SET weekly=true WHERE id=$1',[id]);
  fake.files.set(bucket+'/snapshots/'+id,Buffer.from('copy'));
  const start=fake.calls.length;
  assert.equal(await catalogue.weeklyPresence(other.installed.installationId,id),'unknown');
  assert.equal(fake.calls.length,start);
  assert.equal(await catalogue.weeklyPresence(box,id),'present');
  assert.deepEqual(fake.calls.slice(start),[API+' GET '+bucket+'/ allowed']);
  fake.files.delete(bucket+'/snapshots/'+id);
  assert.equal(await catalogue.weeklyPresence(box,id),'gone');
  await assert.rejects(storage.newestUpload('incoming/'),{name:'AccessDenied'});
  rights(bucket,'ListSnapshots');
  assert.equal(await catalogue.weeklyPresence(box,id),'unknown');
 }finally{storage.close();}
});

test('the worker can only create a new Paris snapshot from a Spanish snapshot',()=>{
 const worker=declared(0),paris='arn:aws:s3:::waitron-es-snapshot-333333333333-eu-west-3/';
 const source=declaredBucket+'/snapshots/one';
 const copy=(name:string,from:string,condition:string)=>allowed(worker,'s3:PutObject',paris+name,
  {'s3:x-amz-copy-source':from,'s3:if-none-match':condition});
 assert(copy('snapshots/one',source,'*'));
 assert(!copy('snapshots/one',source,''));
 assert(!copy('incoming/one',source,'*'));
 assert(!copy('snapshots/one',declaredBucket+'/incoming/one','*'));
 assert(!copy('snapshots/one','other/snapshots/one','*'));
});
