import assert from 'node:assert/strict';
import {test} from 'node:test';
import {cleanupObjects,workerObjects} from '../src/worker-config.ts';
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
   'another region':{...amazon,CLOUD_BACKUP_REGION:'eu-west-3'},
   'another port':{...amazon,CLOUD_BACKUP_ENDPOINT:'https://s3.eu-south-2.amazonaws.com:8443'},
   'a name that only ends like Amazon’s':{...amazon,CLOUD_BACKUP_ENDPOINT:'https://s3.eu-south-2.amazonaws.com.example.test'},
   'imitation storage':{CLOUD_BACKUP_ENDPOINT:'https://storage:8333',CLOUD_BACKUP_REGION:'local'},
  }))assert.throws(()=>open(settings),/^Error: backup.storage_configuration$/,name);
 }
});
