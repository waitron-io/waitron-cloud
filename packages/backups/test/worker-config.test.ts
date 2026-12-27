import assert from 'node:assert/strict';
import {test} from 'node:test';
import {cleanupObjects,workerObjects} from '../src/worker-config.ts';
import {amazon as imitationAmazon,withAwsSettings} from './fixtures/amazon.ts';
test('worker credentials are pinned to the configured HTTPS endpoint and region',()=>{
 const factory=workerObjects({CLOUD_BACKUP_ENDPOINT:'https://localhost:443',CLOUD_BACKUP_REGION:'local',CLOUD_BACKUP_ACCESS_KEY:'local',CLOUD_BACKUP_SECRET_KEY:'local'});
 try{
  assert.throws(()=>factory.objects({endpoint:'https://example.test',region:'local',bucket:'venue-test'}),/backup.storage_configuration/);
  assert.throws(()=>factory.objects({endpoint:'https://localhost:443',region:'other',bucket:'venue-test'}),/backup.storage_configuration/);
  assert(factory.objects({endpoint:'https://localhost:443',region:'local',bucket:'venue-test'}));
 }finally{factory.close();}
 assert.throws(()=>workerObjects({CLOUD_BACKUP_ENDPOINT:'http://localhost',CLOUD_BACKUP_REGION:'local',CLOUD_BACKUP_ACCESS_KEY:'local',CLOUD_BACKUP_SECRET_KEY:'local'}),/backup.storage_configuration/);
 assert.throws(()=>workerObjects({}),/backup.storage_configuration/);
});
test('the storage key may be missing only at the region’s own Amazon address',()=>{
 const amazon={CLOUD_BACKUP_ENDPOINT:'https://s3.eu-south-2.amazonaws.com',CLOUD_BACKUP_REGION:'eu-south-2'};
 for(const open of [workerObjects,cleanupObjects]){
  const factory=open(amazon);assert(factory.objects({endpoint:amazon.CLOUD_BACKUP_ENDPOINT,region:amazon.CLOUD_BACKUP_REGION,bucket:'venue-test'}));factory.close();
  for(const [name,settings] of Object.entries({
   'only the key id':{...amazon,CLOUD_BACKUP_ACCESS_KEY:'half'},
   'only the secret':{...amazon,CLOUD_BACKUP_SECRET_KEY:'half'},
   'only the session token':{...amazon,CLOUD_BACKUP_SESSION_TOKEN:'half'},
   'an empty key id':{...amazon,CLOUD_BACKUP_ACCESS_KEY:''},
   'an empty secret':{...amazon,CLOUD_BACKUP_SECRET_KEY:''},
   'an empty key':{...amazon,CLOUD_BACKUP_ACCESS_KEY:'',CLOUD_BACKUP_SECRET_KEY:''},
   'an empty session token':{...amazon,CLOUD_BACKUP_SESSION_TOKEN:''},
   'another region':{...amazon,CLOUD_BACKUP_REGION:'eu-west-3'},
   'another port':{...amazon,CLOUD_BACKUP_ENDPOINT:'https://s3.eu-south-2.amazonaws.com:8443'},
   'a name that only ends like Amazon’s':{...amazon,CLOUD_BACKUP_ENDPOINT:'https://s3.eu-south-2.amazonaws.com.example.test'},
   'imitation storage':{CLOUD_BACKUP_ENDPOINT:'https://storage:8333',CLOUD_BACKUP_REGION:'local'},
  }))assert.throws(()=>open(settings),/^Error: backup.storage_configuration$/,name);
 }
});
/** Addresses under amazonaws.com or amazonaws.com.cn other than the region's own storage address in its one plain spelling. */
const aliases=['s3.eu-south-2.amazonaws.com.','s3.eu-south-2.amazonaws.com..','S3.EU-SOUTH-2.AMAZONAWS.COM.','s3.amazonaws.com','s3.amazonaws.com.','s3.dualstack.eu-south-2.amazonaws.com','s3-fips.eu-south-2.amazonaws.com','venue.s3.eu-south-2.amazonaws.com','sts.eu-south-2.amazonaws.com','s3.eu-west-3.amazonaws.com','s3.eu-south-2.amazonaws.com:8443','amazonaws.com','s3.eu-south-2.amazonaws.com.cn','s3.eu-south-2.amazonaws.com.cn.'];
test('another Amazon address is refused even with a full key',()=>{
 const key={CLOUD_BACKUP_REGION:'eu-south-2',CLOUD_BACKUP_ACCESS_KEY:'operator',CLOUD_BACKUP_SECRET_KEY:'secret'};
 for(const open of [workerObjects,cleanupObjects]){
  for(const host of aliases)assert.throws(()=>open({...key,CLOUD_BACKUP_ENDPOINT:'https://'+host}),/^Error: backup.storage_configuration$/,host);
  for(const host of ['s3.eu-south-2.amazonaws.com','S3.eu-south-2.amazonaws.com:443','notamazonaws.com','amazonaws.com.example.test'])open({...key,CLOUD_BACKUP_ENDPOINT:'https://'+host}).close();
 }
});
test('an empty session token beside a full key counts as none',()=>{
 const factory=workerObjects({CLOUD_BACKUP_ENDPOINT:'https://s3.eu-south-2.amazonaws.com',CLOUD_BACKUP_REGION:'eu-south-2',CLOUD_BACKUP_ACCESS_KEY:'operator',CLOUD_BACKUP_SECRET_KEY:'secret',CLOUD_BACKUP_SESSION_TOKEN:''});
 assert.deepEqual(factory.credentials,{accessKeyId:'operator',secretAccessKey:'secret'});factory.close();
});
test('a key service that never answers fails the sign-in, and the next upload link works once it answers',async t=>{
 const fake=await imitationAmazon();t.after(()=>fake.close());
 fake.roles.set('server',{trust:{subject:'api'},rights:[]});
 const place={endpoint:'https://s3.eu-south-2.amazonaws.com',region:'eu-south-2',bucket:'venue-test'};
 await withAwsSettings(fake.signInAs('server','api'),async()=>{
  const factory=workerObjects({CLOUD_BACKUP_ENDPOINT:place.endpoint,CLOUD_BACKUP_REGION:place.region});
  try{
   const objects=factory.objects(place),realTimeout=setTimeout;
   fake.silent=true;t.mock.timers.enable({apis:['setTimeout']});
   let failure:string|undefined,seconds=0;
   objects.signCaptureUpload('incoming/a').then(()=>{failure='none';},(error:Error)=>{failure=error.name;});
   // The library's clock runs a second at a time, with a real pause in which its requests can travel.
   for(;failure===undefined&&seconds<60;seconds++){await new Promise(resolve=>realTimeout(resolve,10));t.mock.timers.tick(1000);}
   t.mock.timers.reset();
   assert.equal(failure,'TimeoutError',`after ${seconds} seconds`);
   assert(seconds<=40,`${seconds} seconds`);
   fake.silent=false;
   assert.match((await objects.signCaptureUpload('incoming/a')).uploadUrl,/X-Amz-Credential=ASIA/);
  }finally{factory.close();}
 });
});
