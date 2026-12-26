import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {test} from 'node:test';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {bootstrap} from '../local-stack/bootstrap.mjs';
import {createLeaseIssuer} from '../../packages/registration/src/index.ts';
import {RelayControl} from '../../packages/registration/src/relay-control.ts';
import {connectedVenue,database} from '../../packages/translation/test/fixtures.ts';

const origin='https://cloud.example.test';
const environment={CLOUD_VENUE_SERVICE_LEVELS:'test',CLOUD_TEST_SERVICE_PLANS:'0'};
async function controls(){
 const api=await import('./service-controls.mjs').catch(error=>{if(error.code==='ERR_MODULE_NOT_FOUND')return {};throw error;});
 assert.equal(typeof api.executeTestServiceCommand,'function','test Cloud needs the local service command');
 return api.executeTestServiceCommand;
}

function commandCli(db,directory){
 const connection=new URL(process.env.TEST_DATABASE_URL);connection.searchParams.set('options','-c search_path='+db.schema);
 async function send(input,overrides={}){
   const child=spawn(process.execPath,[fileURLToPath(new URL('./service-controls.mjs',import.meta.url))],{env:{...process.env,...environment,LOCAL_STACK_CONFIG_DIR:directory,DATABASE_URL:connection.href,TEST_CLOUD_ORIGIN:origin,...overrides},stdio:['pipe','pipe','pipe']});
   let stdout='',stderr='';child.stdout.on('data',v=>stdout+=v);child.stderr.on('data',v=>stderr+=v);
   const completed=new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',code=>resolve({code,stdout,stderr}));});
   child.stdin.end(JSON.stringify(input));return completed;
  }
 return send;
}

test('owner menu switch blocks and enables a test venue',async()=>{
 const run=await controls(),db=await database();
 try{
  const issuer=createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'));
  const box=await connectedVenue(db,issuer,origin),context={pool:db.pool,origin,environment};
  await db.pool.query("INSERT INTO guest_menus(venue_id,revision,state) VALUES($1,1,'off')",[box.venueId]);
  const disabled=await run(context,{command:'guest-menu',venueId:box.venueId,enabled:false});
  assert.equal(disabled.state,'blocked');
  assert.equal((await db.pool.query('SELECT state FROM guest_menus WHERE venue_id=$1',[box.venueId])).rows[0].state,'blocked');assert.equal(disabled.url,undefined,'the control must not invent a guest reader URL');
  assert.equal((await run(context,{command:'guest-menu',venueId:box.venueId,enabled:true})).state,'off');
  await db.pool.query("UPDATE venues SET environment='production' WHERE id=$1",[box.venueId]);
  await assert.rejects(run(context,{command:'guest-menu',venueId:box.venueId,enabled:false}),/test_cloud.service_target/);
  assert.equal((await db.pool.query('SELECT state FROM guest_menus WHERE venue_id=$1',[box.venueId])).rows[0].state,'off');
 }finally{await db.close();}
});

test('relay stop and resume use the sending control and refuse outside explicit test mode',async()=>{
 const run=await controls(),db=await database();
 try{
  const context={pool:db.pool,origin,environment},control=new RelayControl(db.pool);
  assert.deepEqual(await run(context,{command:'relay-stop'}),{stopped:true});
  assert.deepEqual(await control.status(),{stopped:true});
  for(const invalid of [{},{CLOUD_VENUE_SERVICE_LEVELS:'production'},{CLOUD_TEST_SERVICE_PLANS:'1'},
   {CLOUD_VENUE_SERVICE_LEVELS:'test',CLOUD_TEST_SERVICE_PLANS:'1'}]){
   await assert.rejects(run({...context,environment:invalid},{command:'relay-resume'}),/test_cloud.service_mode/);
   assert.deepEqual(await control.status(),{stopped:true});
  }
  for(const command of ['translation','relay-approve','relay-revoke'])await assert.rejects(run(context,{command,enabled:true}),/test_cloud.service_command/);
  assert.deepEqual(await run(context,{command:'relay-resume'}),{stopped:false});
  assert.deepEqual(await run(context,{command:'relay-status'}),{stopped:false});
 }finally{await db.close();}
});

// The child must use the selected database, finish schema checks and keep private stdin out of logs.
test('service command runs from private stdin and reports refusal without echoing secrets',async()=>{
 const db=await database(),directory=await mkdtemp(join(tmpdir(),'test-service-cli-'));
 try{
  await bootstrap(directory);
  const cli=commandCli(db,directory);
  const success=await cli({command:'relay-stop'});
  assert.equal(success.code,0,success.stderr);assert.deepEqual(JSON.parse(success.stdout),{stopped:true});
  const refused=await cli({command:'relay-resume',privateToken:'never-echo-this'}, {CLOUD_VENUE_SERVICE_LEVELS:'0'});
  assert.equal(refused.code,1);assert.equal(refused.stdout,'');assert.ok(!refused.stderr.includes('never-echo-this'));
  const parsedFailure=await cli({command:'unknown',privateToken:'never-echo-this'});
  assert.equal(parsedFailure.code,1);assert.equal(parsedFailure.stdout,'');assert.ok(!parsedFailure.stderr.includes('never-echo-this'));
  assert.deepEqual(await new RelayControl(db.pool).status(),{stopped:true});
 }finally{await rm(directory,{recursive:true,force:true});await db.close();}
});
