import {S3Client,ListObjectsV2Command} from '@aws-sdk/client-s3';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes} from 'node:crypto';
import {BackupObjects} from '../src/storage.ts';
import {captureRuntime} from '../src/capture-config.ts';
import {amazon as imitationAmazon,arn,storageKey,withAwsSettings} from './fixtures/amazon.ts';
test('capture configuration is opt-in and refuses partial settings',()=>{
 assert.equal(captureRuntime({}),undefined);
 assert.throws(()=>captureRuntime({CLOUD_BACKUP_MASTER_KEY:'broken'}));
});
test('runtime pins authority and object credentials to operator endpoint and region',async()=>{
 const runtime=configuredRuntime();
 try{const location={endpoint:'https://store.test',region:'local',bucket:'venue-one'};assert.equal(runtime.options.objects(location),runtime.options.objects(location));assert.throws(()=>runtime.options.objects({endpoint:'https://attacker.test',region:'local',bucket:'venue-one'}),/storage_configuration/);await assert.rejects(runtime.options.grant({endpoint:'https://attacker.test',region:'local',bucket:'venue-one'},{kind:'capture',scope:'incoming/test',bucket:'venue-one'}),/storage_configuration/);}finally{runtime.close();}
});

function configuredRuntime(){
 const key=generateKeyPairSync('rsa',{modulusLength:2048}).privateKey.export({type:'pkcs8',format:'pem'}).toString();
 return captureRuntime({CLOUD_BACKUP_MASTER_KEY:randomBytes(32).toString('hex'),CLOUD_BACKUP_ENDPOINT:'https://store.test',CLOUD_BACKUP_REGION:'local',CLOUD_BACKUP_ACCESS_KEY:'operator',CLOUD_BACKUP_SECRET_KEY:'secret',CLOUD_BACKUP_AUTHORITY:JSON.stringify({issuer:'https://identity.test',audience:'backup',keyId:'test',privateKey:key,roles:{capture:'upload',stream:'stream',restore:'restore'}})})!;
}

test('the direct upload address signs only the reserved path and the create-only header',async()=>{
 const runtime=configuredRuntime();
 try{
  const location={endpoint:'https://store.test',region:'local',bucket:'venue-one'};
  assert.ok(runtime.options.signUpload,'configured storage must be able to sign a capture upload');
  const {uploadUrl,expiresAt}=await runtime.options.signUpload(location,'incoming/test');
  const url=new URL(uploadUrl),query=url.searchParams;
  assert.equal(url.origin,'https://store.test');
  assert.equal(url.pathname,'/venue-one/incoming/test');
  assert.equal(query.get('X-Amz-SignedHeaders'),'host;if-none-match');
  assert.equal(query.get('X-Amz-Expires'),'900');
  assert.equal(query.get('X-Amz-Credential')?.split('/')[0],'operator');
  assert.ok([...query.keys()].every(name=>!name.toLowerCase().includes('checksum')));
  assert.ok(Date.parse(expiresAt)>Date.now()&&Date.parse(expiresAt)<=Date.now()+900_000);
  await assert.rejects(runtime.options.signUpload({...location,endpoint:'https://different.test'},'incoming/test'),/storage_configuration/);
  await assert.rejects(runtime.options.signUpload({...location,region:'different'},'incoming/test'),/storage_configuration/);
  await assert.rejects(runtime.options.signUpload(location,'snapshots/test'),/storage_scope/);
 }finally{runtime.close();}
});

const tokens=()=>({issuer:'https://identity.test',audience:'backup',keyId:'test',privateKey:generateKeyPairSync('rsa',{modulusLength:2048}).privateKey.export({type:'pkcs8',format:'pem'}).toString(),roles:{capture:'upload',stream:'stream',restore:'restore'}});
const restoreRole='arn:aws:iam::333333333333:role/waitron-es-a-restore',key={CLOUD_BACKUP_ACCESS_KEY:'operator',CLOUD_BACKUP_SECRET_KEY:'secret'};
const amazon={CLOUD_BACKUP_ENDPOINT:'https://s3.eu-south-2.amazonaws.com',CLOUD_BACKUP_REGION:'eu-south-2'},imitation={CLOUD_BACKUP_ENDPOINT:'https://store.test',CLOUD_BACKUP_REGION:'local',...key};
const start=(settings:Record<string,string>,authority:unknown)=>captureRuntime({CLOUD_BACKUP_MASTER_KEY:randomBytes(32).toString('hex'),...settings,CLOUD_BACKUP_AUTHORITY:JSON.stringify(authority)})!.close();
test('each storage takes only its own form of CLOUD_BACKUP_AUTHORITY',()=>{
 start(amazon,{restoreRole});start({...amazon,...key},{restoreRole});start(imitation,tokens());
 for(const [name,settings,authority] of [
  ['the old form at Amazon',{...amazon,...key},tokens()],
  ['both forms at Amazon',{...amazon,...key},{...tokens(),restoreRole}],
  ['both forms at imitation storage',imitation,{...tokens(),restoreRole}],
  ['the restore role at imitation storage',imitation,{restoreRole}],
  ['an address beside the restore role',amazon,{restoreRole,address:'https://keys.test'}],
  ['a role that is not one',amazon,{restoreRole:'waitron-es-a-restore'}],
  ['a role that is not text',amazon,{restoreRole:1}],
  ['a role inside a list',amazon,{restoreRole:[restoreRole]}],
  ['nothing at Amazon',amazon,null],
  ['an empty key at Amazon',{...amazon,CLOUD_BACKUP_ACCESS_KEY:'',CLOUD_BACKUP_SECRET_KEY:''},{restoreRole}],
  ...['s3.eu-south-2.amazonaws.com.','s3.amazonaws.com','s3.eu-south-2.amazonaws.com.cn'].flatMap(host=>[tokens(),{restoreRole}].map(authority=>[host+' with a key',{...amazon,...key,CLOUD_BACKUP_ENDPOINT:'https://'+host},authority] as const)),
 ] as const)assert.throws(()=>start(settings,authority),/^Error: backup.storage_configuration$/,name);
});
test('only Amazon refuses the old form of upload, which asks for keys',()=>{
 for(const [settings,authority,signedOnly] of [[amazon,{restoreRole},true],[imitation,tokens(),false]] as const){
  const runtime=captureRuntime({CLOUD_BACKUP_MASTER_KEY:randomBytes(32).toString('hex'),...settings,CLOUD_BACKUP_AUTHORITY:JSON.stringify(authority)})!;
  assert.equal(runtime.options.signedUploadsOnly,signedOnly);runtime.close();
 }
});
test('one sign-in serves the start, every storage place and every restore',async()=>{
 const fake=await imitationAmazon(),rights=[{Effect:'Allow',Action:['s3:GetObject','kms:Decrypt'],Resource:['arn:aws:s3:::*',storageKey]}];
 fake.roles.set('api',{trust:{subject:'api'},rights});fake.roles.set('restore',{trust:{principal:arn('api')},rights});
 try{
  await withAwsSettings(fake.signInAs('api','api'),async()=>{
   const runtime=captureRuntime({CLOUD_BACKUP_MASTER_KEY:randomBytes(32).toString('hex'),...amazon,CLOUD_BACKUP_CA_FILE:fake.caFile,CLOUD_BACKUP_AUTHORITY:JSON.stringify({restoreRole:arn('restore')})})!;
   const place=(bucket:string)=>({endpoint:amazon.CLOUD_BACKUP_ENDPOINT,region:amazon.CLOUD_BACKUP_REGION,bucket});
   try{
    await runtime.signIn();
    for(const bucket of ['venue-one','venue-two'])await runtime.options.signUpload!(place(bucket),'incoming/a');
    for(const name of ['one','two'])await runtime.options.grant(place('venue-one'),{kind:'restore',bucket:'venue-one',scope:'snapshots/'+name});
   }finally{runtime.close();}
  });
  assert.deepEqual(fake.asked.map(({action,role})=>`${action} ${role}`),['AssumeRoleWithWebIdentity api','AssumeRole restore','AssumeRole restore']);
 }finally{await fake.close();}
});

test('only an explicitly configured stream role grants temporary writer and recovery credentials',async t=>{
 const fake=await imitationAmazon(),streamRole=arn('waitron-es-a-stream');
 const env={...amazon,...key,CLOUD_BACKUP_MASTER_KEY:randomBytes(32).toString('hex'),CLOUD_BACKUP_CA_FILE:fake.caFile};
 const open=(authority:object)=>captureRuntime({...env,CLOUD_BACKUP_AUTHORITY:JSON.stringify(authority)})!;
 try{
  const off=open({restoreRole});
  assert.equal(off.options.managedStreams,undefined);
  off.close();
  fake.keys.set('operator',{role:'api',ends:Infinity});
  fake.roles.set('waitron-es-a-stream',{trust:{principal:arn('api')},rights:[]});
  const runtime=open({restoreRole,streamRole});
  try{
   const streams=runtime.options.managedStreams!;
   const venueId='11111111-2222-3333-4444-555555555555',prefix='streams/'+venueId+'/';
   const location={endpoint:amazon.CLOUD_BACKUP_ENDPOINT,region:'eu-south-2',bucket:'waitron-es-stream-333333333333-eu-south-2'};
   await withAwsSettings({AWS_ENDPOINT_URL_STS:fake.endpoint},async()=>{
    const writer=await streams.provision({venueId,location,prefix});
    assert.equal(writer.writerCredentials.sessionToken,'t');
    const read=streams.reader!;
    const reader=await read({venueId,location,prefix,reference:writer.readerReference});
    assert.equal(reader.sessionToken,'t');
    assert.notEqual(writer.writerCredentials.accessKeyId,reader.accessKeyId);
    await assert.rejects(streams.provision({venueId,location:{...location,endpoint:'https://other.invalid'},prefix}),/storage_scope/);
    await assert.rejects(read({venueId,location,prefix:'streams/',reference:writer.readerReference}),/storage_scope/);
    await assert.rejects(streams.read(writer.readerReference,location,prefix+'base'),/storage_scope/);
    t.mock.method(BackupObjects.prototype,'read',async()=>Buffer.from('pointer'));
    await streams.read(writer.readerReference,location,prefix+'current.json');
    const policies=fake.asked.map(request=>JSON.parse(request.policy!).Statement);
    assert.deepEqual(policies.map(policy=>policy.flatMap((rule:{Action:string|string[]})=>rule.Action)),[
     ['s3:GetObject','s3:PutObject','s3:DeleteObject','s3:ListBucket'],
     ['s3:GetObject','s3:ListBucket'],
     ['s3:GetObject'],
    ]);
    assert.equal(policies[2][0].Resource,'arn:aws:s3:::'+location.bucket+'/'+prefix+'current.json');
    const folder=prefix+'gen-2-'+venueId+'-20260925T175500Z/';
    const latest=new Date('2026-09-26T14:00:00Z');
    t.mock.method(S3Client.prototype,'send',async(command:ListObjectsV2Command)=>{
     assert(command instanceof ListObjectsV2Command);
     assert.equal(command.input.Bucket,location.bucket);
     assert.equal(command.input.Prefix,folder);
     return command.input.ContinuationToken==='second'
      ?{Contents:[{LastModified:latest},{LastModified:new Date(1)}]}
      :{Contents:[{LastModified:new Date(0)}],IsTruncated:true,NextContinuationToken:'second'};
    });
    assert.deepEqual(await streams.newestUpload!(writer.readerReference,location,folder),latest);
    await streams.provision({venueId,location:{...location,endpoint:location.endpoint+'/'},prefix});
   });
  }finally{runtime.close();}
 }finally{await fake.close();}
});

test('owners may delete copies only when the account server names a usable second storage place',()=>{
 const paris={CLOUD_BACKUP_SECOND_ENDPOINT:'https://s3.eu-west-3.amazonaws.com',CLOUD_BACKUP_SECOND_REGION:'eu-west-3'};
 for(const [name,settings,authority,on] of [
  ['neither setting',amazon,{restoreRole},false],
  ['only the address',{...amazon,CLOUD_BACKUP_SECOND_ENDPOINT:paris.CLOUD_BACKUP_SECOND_ENDPOINT},{restoreRole},false],
  ['only the region',{...amazon,CLOUD_BACKUP_SECOND_REGION:'eu-west-3'},{restoreRole},false],
  ['both empty',{...amazon,CLOUD_BACKUP_SECOND_ENDPOINT:'',CLOUD_BACKUP_SECOND_REGION:''},{restoreRole},false],
  ['the first region again',{...amazon,...paris,CLOUD_BACKUP_SECOND_REGION:'eu-south-2'},{restoreRole},false],
  ['an address that is not safe',{...amazon,...paris,CLOUD_BACKUP_SECOND_ENDPOINT:'http://localhost'},{restoreRole},false],
  ['both',{...amazon,...paris},{restoreRole},true],
  ['stand-in storage, which has one place',imitation,tokens(),true],
 ] as const){
  const runtime=captureRuntime({CLOUD_BACKUP_MASTER_KEY:randomBytes(32).toString('hex'),...settings,CLOUD_BACKUP_AUTHORITY:JSON.stringify(authority)})!;
  try{assert.equal(runtime.options.ownerDeletion,on,name);}finally{runtime.close();}
 }
});

test('Paris restore grants stay in the configured account and only allow the approved snapshot',async t=>{
 const fake=await imitationAmazon(),rights=[{Effect:'Allow',Action:['s3:GetObject','kms:Decrypt'],Resource:['arn:aws:s3:::*',storageKey]}];
 fake.roles.set('api',{trust:{subject:'api'},rights});
 fake.roles.set('restore',{trust:{principal:arn('api')},rights});
 try{
  await withAwsSettings(fake.signInAs('api','api'),async()=>{
   const runtime=captureRuntime({CLOUD_BACKUP_MASTER_KEY:randomBytes(32).toString('hex'),...amazon,CLOUD_BACKUP_CA_FILE:fake.caFile,CLOUD_BACKUP_AUTHORITY:JSON.stringify({restoreRole:arn('restore')})})!;
   const paris={endpoint:'https://s3.eu-west-3.amazonaws.com',region:'eu-west-3',bucket:'waitron-es-snapshot-333333333333-eu-west-3'};
   const grant=(place:typeof paris)=>runtime.options.grant(place,{kind:'restore',bucket:place.bucket,scope:'snapshots/month'});
   try{
    await assert.rejects(grant({...paris,bucket:'waitron-es-snapshot-444444444444-eu-west-3'}),/storage_configuration/);
    await assert.rejects(grant({...paris,endpoint:'https://other.test'}),/storage_configuration/);
    await assert.rejects(runtime.options.grant(paris,{kind:'capture',bucket:paris.bucket,scope:'incoming/month'}),/storage_configuration/);
    const {credentials}=await grant(paris);
    const reader=new BackupObjects({...paris,endpoint:fake.endpoint},credentials,fake.ca);
    try{
     fake.files.set(paris.bucket+'/snapshots/month',Buffer.from('selected'));
     fake.files.set(paris.bucket+'/snapshots/other',Buffer.from('other'));
     assert.deepEqual(await reader.read('snapshots/month'),Buffer.from('selected'));
     await assert.rejects(reader.read('snapshots/other'),{name:'AccessDenied'});
    }finally{reader.close();}
    const prior=fake.asked.length;
    t.mock.method(BackupObjects.prototype,'stage',async function(this:BackupObjects,key:string){
     assert.deepEqual(this.location,paris);
     assert.equal(key,'snapshots/month');
     throw Error('reached regional reader');
    });
    await assert.rejects(runtime.options.stageMonth!(paris,'snapshots/month',{}),/reached regional reader/);
    assert.equal(fake.asked.length,prior+1);
    assert.equal(fake.asked.at(-1)?.role,'restore');
    assert.match(fake.asked.at(-1)?.policy??'',/snapshots\/month/);
   }finally{runtime.close();}
  });
 }finally{await fake.close();}
});

test('Cloud fetches months only from the shared storage in Spain of its own account',()=>{
 const shared='waitron-es-snapshot-333333333333-eu-south-2',spain={endpoint:amazon.CLOUD_BACKUP_ENDPOINT,region:'eu-south-2',bucket:shared};
 const check=(settings:Record<string,string>,authority:unknown,rows:(readonly [string,typeof spain,boolean])[])=>{
  const runtime=captureRuntime({CLOUD_BACKUP_MASTER_KEY:randomBytes(32).toString('hex'),...settings,CLOUD_BACKUP_AUTHORITY:JSON.stringify(authority)})!;
  try{for(const [name,place,expected] of rows)assert.equal(runtime.fetchesMonths(place),expected,name);}finally{runtime.close();}
 };
 check(amazon,{restoreRole},[
  ['the shared storage',spain,true],
  ['the same address with a final slash',{...spain,endpoint:spain.endpoint+'/'},true],
  ['a name of its own',{...spain,bucket:'restaurant-one'},false],
  ['a suffix',{...spain,bucket:shared+'-one'},false],
  ['11 digits',{...spain,bucket:'waitron-es-snapshot-33333333333-eu-south-2'},false],
  ['another account',{...spain,bucket:'waitron-es-snapshot-444444444444-eu-south-2'},false],
  ['the live backup storage',{...spain,bucket:'waitron-es-stream-333333333333-eu-south-2'},false],
  ['the storage in Paris',{endpoint:'https://s3.eu-west-3.amazonaws.com',region:'eu-west-3',bucket:'waitron-es-snapshot-333333333333-eu-west-3'},false],
  ['another region',{...spain,region:'eu-west-3'},false],
  ['another address',{...spain,endpoint:'https://store.test'},false],
 ]);
 check(imitation,tokens(),[['imitation storage',{endpoint:'https://store.test',region:'local',bucket:shared},false],['Amazon’s name while Cloud uses imitation storage',spain,false]]);
});
