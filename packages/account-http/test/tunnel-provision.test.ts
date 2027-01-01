import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {generateKeyPairSync,randomBytes,randomUUID,sign} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer as httpServer,request as httpRequest} from 'node:http';
import {createServer as httpsServer} from 'node:https';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {test} from 'node:test';
import type {HttpBindings} from '@hono/node-server';
import {BillingStore,createLeaseIssuer,encodeMachine,insertVenueInstallation,InstallationStore,OrganisationPlanStore,RegistrationStore,transaction,type PlanMode} from '@waitron-cloud/registration';
import {BackupCatalogue} from '@waitron-cloud/backups/catalogue';
import {BackupKeyVault} from '@waitron-cloud/backups/keys';
import {event} from '../../registration/test/fixtures/venue-service.ts';
import {fillCell,startGuestMenuTrial} from '../../remote-access/test/fixtures/guest-menu.ts';
import {createPublicGate,type PublicGateRoute} from '../../remote-access/src/public-gate.ts';
import {RemoteAccessStore} from '@waitron-cloud/remote-access/placement';
import {connectedVenue,database} from '../../translation/test/fixtures.ts';
import {createAccountApp} from '../src/app.ts';
import {AccountRateLimiter} from '../src/rate-limit.ts';
import {startAccountServer} from '../src/server.ts';
import {TunnelProvisionMachine} from '../src/tunnel-provision.ts';

const origin='https://cloud.example.test',path='/api/installations/tunnel-provision';
const peer=()=>randomBytes(32).toString('base64');
async function fixture(planMode:PlanMode='existing'){
 const db=await database();try{
  const issuer=createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'));
  const v=await connectedVenue(db,issuer,origin),cellId=randomUUID(),key=peer(),store=new RemoteAccessStore(db.pool,planMode);
  if(planMode==='test-free-paid')await new OrganisationPlanStore(db.pool).set(v.organisationId,'paid');
  const cell={id:cellId,country:'ES',provider:'aws',environment:'test',suffix:'cell.example.test',subnet:17,publicKey:peer(),endpoint:'gateway.example.test:51820'};
  await store.createCell(cell);
  const options={pool:db.pool,outbox:db.outbox,leaseIssuer:issuer,planMode,
   config:{portalOrigin:origin,production:true,rateKey:db.rateKey,trustedProxyIps:[]},tunnelProvision:{installationId:v.installationId,cellId}};
  const app=createAccountApp(options);
  const request=async(proof:unknown,target=app,headers:Record<string,string>={},method='POST')=>target.request(origin+path,{method,
   headers:{'content-type':'application/json',...headers},...(method==='GET'?{}:{body:JSON.stringify(proof)})},{incoming:{socket:{remoteAddress:'203.0.113.1'}}} as HttpBindings);
  const proof=(body:unknown={peerPublicKey:key},lease=v.lease,issuedAt=Date.now())=>v.proof('tunnel-provision',body,randomUUID(),lease,undefined,issuedAt);
  return {db,v,issuer,store,cell,cellId,key,options,app,request,proof,revision:planMode==='test-free-paid'?1:0,post:()=>request(proof())};
 }catch(error){await db.close();throw error;}
}
type Fixture=Awaited<ReturnType<typeof fixture>>;
function plannedHandover(f:Fixture,settings:Partial<Parameters<typeof createAccountApp>[0]>={}){
 const options={...f.options,plannedHandover:true,config:{...f.options.config,production:false},...settings};
 const app=createAccountApp(options);
 const successor=generateKeyPairSync('ed25519'),successorKey=successor.publicKey.export({type:'spki',format:'der'}).toString('base64url');
 const tunnelKey=peer(),handoverId=randomUUID(),nodeId=randomUUID();
 const post=async(path:string,body:unknown,target=app,key=successor.privateKey)=>{
  const payload=encodeMachine({origin,action:'planned-handover',installationId:f.v.installationId,operationId:randomUUID(),issuedAt:Date.now(),lease:'',body:JSON.stringify(body)});
  return target.request(origin+'/api/installations/planned-handover'+path,{method:'POST',headers:{'content-type':'application/json'},
   body:JSON.stringify({payload:payload.toString('base64url'),signature:sign(null,payload,key).toString('base64url')})},
  {incoming:{socket:{remoteAddress:'203.0.113.1'}}} as HttpBindings);
 };
 const confirm=(nonce:string,changes:{venueId?:string;successorKey?:string;tunnelKey?:string;operationId?:string}={})=>f.v.signProof(Buffer.from(JSON.stringify([
  'waitron-cloud-planned-handover-v1',origin,changes.venueId??f.v.venueId,f.v.installationId,changes.operationId??handoverId,nodeId,
  changes.successorKey??successorKey,changes.tunnelKey??tunnelKey,nonce,
 ])));
 return {app,options,post,tunnelKey,successorKey,confirm,
  challenge:()=>post('/challenge',['planned-handover-challenge',successorKey]),
  submit:(nonce:string,target=app)=>post('',['planned-handover-submit',confirm(nonce)],target)};
}
function emergencyHandover(f:Fixture,settings:Partial<Parameters<typeof createAccountApp>[0]>={}){
 const options={...f.options,emergencyHandover:true,config:{...f.options.config,production:false},...settings};
 const app=createAccountApp(options),local=generateKeyPairSync('ed25519'),cloud=generateKeyPairSync('ed25519');
 const spare={sourceNodeId:randomUUID(),nodeId:randomUUID(),
  localPublicKey:local.publicKey.export({type:'spki',format:'der'}).toString('base64'),
  cloudPublicKey:cloud.publicKey.export({type:'spki',format:'der'}).toString('base64url'),tunnelPublicKey:peer()};
 const post=(action:string,proof:unknown,target=app)=>target.request(origin+'/api/installations/'+action,{method:'POST',
  headers:{'content-type':'application/json'},body:JSON.stringify(proof)},
  {incoming:{socket:{remoteAddress:'203.0.113.1'}}} as HttpBindings);
 const chartBody={nodes:[
  {contactUrl:'https://old.example.test',nodeId:spare.sourceNodeId,standing:'sell-only'},
  {contactUrl:'https://spare.example.test',nodeId:spare.nodeId,standing:'serving-primary'},
 ],term:2};
 const signed=JSON.stringify({body:chartBody,signerNodeId:spare.nodeId,
  signature:sign(null,Buffer.from(JSON.stringify(chartBody)),local.privateKey).toString('base64'),endorsements:[]});
 const chart=Buffer.from(signed.padEnd(32_768,' ')).toString('base64url');
 const operationId=randomUUID();
 const submit=(target=app,record=chart,key=cloud.privateKey)=>{
  const payload=encodeMachine({origin,action:'emergency-handover',installationId:f.v.installationId,
   operationId,issuedAt:Date.now(),lease:'',
   body:JSON.stringify(['waitron-cloud-emergency-handover-v1',origin,f.v.venueId,f.v.installationId,operationId,record])});
  return post('emergency-handover',{payload:payload.toString('base64url'),signature:sign(null,payload,key).toString('base64url')},target);
 };
 return {options,post,spare,chart,submit,nominate:(target=app)=>post('renew',f.v.proof('renew',{emergencySpare:spare}),target)};
}

test('the nominated spare moves the same address once and an exact retry reads it back',async t=>{
 const f=await fixture('test-venue-levels');t.after(()=>f.db.close());
 await startGuestMenuTrial(f.db.pool,f.v);
 const original=await f.store.provision(f.v.installationId,f.cellId,f.key);
 const h=emergencyHandover(f),nominated=await h.nominate();
 assert.equal(nominated.status,200,await nominated.text());
 assert.throws(()=>createAccountApp({...h.options,leaseIssuer:undefined}),/emergency_handover.installation_issuer_required/);
 const plannedOnly=createAccountApp({...h.options,emergencyHandover:false,plannedHandover:true});
 assert.equal((await h.submit(plannedOnly)).status,404);
 const first=await h.submit();
 assert.equal(first.status,200,await first.clone().text());
 const moved=await first.json();
 assert.notEqual(moved.installationId,f.v.installationId);
 assert.equal(moved.placement.publicHostname,original.publicHostname);
 assert.equal(moved.placement.staffHostname,original.staffHostname);
 assert.equal(moved.placement.peerPublicKey,h.spare.tunnelPublicKey);
 const retired=await h.post('renew',f.v.proof('renew'));
 assert.equal(retired.status,403);
 assert.deepEqual(await retired.json(),{error:'revoked',emergencyChart:h.chart});
 const restarted=createAccountApp({...h.options,pool:f.db.secondPool});
 assert.deepEqual(await (await h.submit(restarted)).json(),moved);
 const changed=Buffer.from(JSON.stringify(JSON.parse(Buffer.from(h.chart,'base64url').toString()),null,1)).toString('base64url');
 assert.equal((await h.submit(restarted,changed)).status,409);
 assert.equal((await h.submit(restarted,h.chart,generateKeyPairSync('ed25519').privateKey)).status,401);
 const thirdKey=generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'der'}).toString('base64url');
 const third=await transaction(f.db.pool,client=>insertVenueInstallation(client,f.v.venueId,thirdKey,moved.installationId));
 await f.store.provision(third.id,f.cellId,peer());
 assert.equal((await h.submit(restarted)).status,409);
});

test('the spare can recover its committed installation ID after the venue trial expires',async t=>{
 const f=await fixture('test-venue-levels');t.after(()=>f.db.close());
 await startGuestMenuTrial(f.db.pool,f.v);
 await f.store.provision(f.v.installationId,f.cellId,f.key);
 const h=emergencyHandover(f);
 assert.equal((await h.nominate()).status,200);
 const first=await h.submit();
 assert.equal(first.status,200,await first.clone().text());
 const moved=await first.json();
 await f.db.pool.query(`UPDATE billing_trials SET started_on=(clock_timestamp() AT TIME ZONE 'UTC')::date-14,
  ends_on=(clock_timestamp() AT TIME ZONE 'UTC')::date WHERE venue_id=$1`,[f.v.venueId]);
 const restarted=createAccountApp({...h.options,pool:f.db.secondPool});
 const retry=await h.submit(restarted);
 assert.equal(retry.status,200,await retry.clone().text());
 assert.deepEqual(await retry.json(),moved);
 assert.deepEqual((await f.store.manifest(f.cellId,Date.now())).routes,[]);
});

test('the spare can move the route while the old box’s renewal allowance is full',async t=>{
 const f=await fixture('test-venue-levels');t.after(()=>f.db.close());
 await startGuestMenuTrial(f.db.pool,f.v);
 await f.store.provision(f.v.installationId,f.cellId,f.key);
 const h=emergencyHandover(f);
 assert.equal((await h.nominate()).status,200);
 const limiter=new AccountRateLimiter(f.db.pool,f.db.rateKey);
 for(let n=0;n<30;n++)await limiter.consume([{scope:'installation-key',subject:f.v.installationId,limit:30,windowSeconds:60}]);
 const moved=await h.submit();
 assert.equal(moved.status,200,await moved.text());
});

test('an expired or withdrawn spare or a revoked source cannot move the address',async t=>{
 const f=await fixture('test-venue-levels');t.after(()=>f.db.close());
 await startGuestMenuTrial(f.db.pool,f.v);
 await f.store.provision(f.v.installationId,f.cellId,f.key);
 const h=emergencyHandover(f);
 let now=Date.now();t.mock.method(Date,'now',()=>now);
 assert.equal((await h.nominate()).status,200);
 now+=86_400_000;
 assert.equal((await h.submit()).status,403);
 assert.equal((await h.nominate()).status,200);
 assert.equal((await h.post('renew',f.v.proof('renew'))).status,200);
 assert.equal((await h.submit()).status,403);
 assert.deepEqual((await f.store.manifest(f.cellId,Date.now())).routes.map(r=>r.installationId),[f.v.installationId]);
 assert.equal((await h.nominate()).status,200);
 assert.equal((await h.post('revoke',f.v.proof('revoke'))).status,200);
 assert.equal((await h.submit()).status,403);
});

test('a signed planned move restores the same guest menu URL after the old box stops serving',async t=>{
 const f=await fixture('test-venue-levels');t.after(()=>f.db.close());
 await startGuestMenuTrial(f.db.pool,f.v);
 const before=await f.store.provision(f.v.installationId,f.cellId,f.key);
 const [originalRoute]=(await f.store.manifest(f.cellId,Date.now())).routes;
 assert.equal(originalRoute?.installationId,f.v.installationId);
 const scratch=await mkdtemp(join(tmpdir(),'d684-tls-'));t.after(()=>rm(scratch,{recursive:true}));
 const keyFile=join(scratch,'key.pem'),certFile=join(scratch,'cert.pem');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj',`/CN=${before.staffHostname}`,
  '-addext',`subjectAltName=DNS:${before.staffHostname}`,'-keyout',keyFile,'-out',certFile],{stdio:'ignore'});
 const cert=await readFile(certFile);
 const successor=httpsServer({key:await readFile(keyFile),cert},(_req,res)=>{res.setHeader('content-type','text/html');res.end('Menu from the new box');});
 successor.listen(0,'127.0.0.1');await once(successor,'listening');t.after(()=>{successor.closeAllConnections();successor.close();});
 const target=successor.address();assert.ok(target&&typeof target==='object');
 const handover=plannedHandover(f);
 let routes:PublicGateRoute[]=[];
 const refresh=async()=>{routes=(await f.store.manifest(f.cellId,Date.now())).routes.map(route=>({
  ...route,address:route.peerPublicKey===handover.tunnelKey?'127.0.0.1':'127.0.0.2',
 }));};
 const gate=createPublicGate({key:randomBytes(32),ca:cert,routes:()=>routes,
  menu:{port:target.port,match:path=>path==='/menu'?'page':undefined,authorize:async()=>true}});
 const server=httpServer(gate.handle);server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close();});
 const address=server.address();assert.ok(address&&typeof address==='object');
 const menu=()=>new Promise<{status:number;body:string}>((resolve,reject)=>{
  const req=httpRequest({host:'127.0.0.1',port:address.port,path:'/menu',headers:{host:before.publicHostname,
   'x-waitron-sni':before.publicHostname,'x-waitron-client-ip':'192.0.2.1'}},res=>{
   let body='';res.setEncoding('utf8');res.on('data',part=>{body+=part;});res.on('error',reject);
   res.on('end',()=>resolve({status:res.statusCode!,body}));
  });req.on('error',reject);req.end();
 });
 await refresh();assert.equal((await menu()).status,503,'the gateway still points to the stopped box');
 const challenge=await handover.challenge();
 const response=challenge.ok?await handover.post('',['planned-handover-submit',handover.confirm((await challenge.json()).nonce)]):challenge;
 await refresh();
 const recovered=await menu();assert.equal(recovered.status,200,`handover replied ${response.status}: ${await response.clone().text()}`);
 assert.equal(recovered.body,'Menu from the new box');
 assert.equal(response.status,200);
 const {installationId}=await response.json();assert.notEqual(installationId,f.v.installationId);
 const [route]=(await f.store.manifest(f.cellId,Date.now())).routes;
 assert.deepEqual(route,{...originalRoute,installationId,peerPublicKey:handover.tunnelKey});
 const installations=new InstallationStore(f.db.pool,f.issuer,origin);
 await assert.rejects(installations.execute('renew',f.v.proof('renew')), {code:'revoked'});
});
async function backedUp(f:Fixture){
 const vault=new BackupKeyVault(randomBytes(32));
 await new BackupCatalogue(f.db.pool,vault,{} as never,'existing',undefined,true)
  .provision(f.v.installationId,{endpoint:'https://s3.example.test',bucket:'venue-copies',region:'eu-west-3'});
 return {captures:{vault,objects:{},authority:{}} as never,
  owner:async()=>(await f.db.pool.query('SELECT installation_id FROM backup_locations WHERE venue_id=$1',[f.v.venueId])).rows[0].installation_id};
}
async function liveVenue(f:Fixture){
 const cell={...f.cell,id:randomUUID(),environment:'production',subnet:18,suffix:'menus.example.test',publicKey:peer()};
 await f.store.createCell(cell);
 await f.db.pool.query("UPDATE venues SET environment='production' WHERE id=$1",[f.v.venueId]);
 const backups=await backedUp(f);
 const settings={config:f.options.config,captures:backups.captures,tunnelProvision:{mode:'customer' as const,cells:{cellId:cell.id}}};
 return {cell,backups,settings};
}

for(const access of [true,false])test(`a planned move takes a live venue's backups to the new box with outside access ${access?'on':'off'}`,async t=>{
 const f=await fixture();t.after(()=>f.db.close());
 const {cell,backups,settings}=await liveVenue(f);
 const original=access?await f.store.provision(f.v.installationId,cell.id,f.key):undefined;
 // The box keeps the assigned staff name while the portal shows the owner's own.
 await f.db.pool.query("UPDATE remote_hostnames SET hostname='staff.cafe.example.test' WHERE kind='staff'");
 const h=plannedHandover(f,settings),challenge=await h.challenge();
 assert.equal(challenge.status,200,await challenge.clone().text());
 assert.throws(()=>createAccountApp({...h.options,leaseIssuer:undefined}),/planned_handover.installation_issuer_required/);
 const {nonce}=await challenge.json();
 assert.equal((await h.submit(nonce,createAccountApp({...h.options,plannedHandover:false}))).status,503);
 const response=await h.submit(nonce);
 assert.equal(response.status,200,await response.clone().text());
 const moved=await response.json();
 assert.notEqual(moved.installationId,f.v.installationId);
 assert.deepEqual(moved,{installationId:moved.installationId,venueId:f.v.venueId,
  ...(original&&{placement:{...original,installationId:moved.installationId,peerPublicKey:h.tunnelKey}})});
 assert.equal(await backups.owner(),moved.installationId);
 const {rows}=await f.db.pool.query('SELECT installation_id FROM remote_placements');
 assert.deepEqual(rows,access?[{installation_id:moved.installationId}]:[]);
 const repeat=await h.submit(nonce,createAccountApp({...h.options,pool:f.db.secondPool}));
 assert.equal(repeat.status,200,await repeat.clone().text());
 assert.deepEqual(await repeat.json(),moved);
});

for(const kind of ['a planned','an emergency'])test(`${kind} move and an owner approving the same live box at once both finish`,async t=>{
 const f=await fixture();t.after(()=>f.db.close());
 const {cell,backups,settings}=await liveVenue(f);
 await f.store.provision(f.v.installationId,cell.id,f.key);
 let submit:()=>Promise<Response>;
 if(kind==='a planned'){
  const h=plannedHandover(f,settings),challenge=await h.challenge();
  assert.equal(challenge.status,200,await challenge.clone().text());
  const {nonce}=await challenge.json();submit=async()=>h.submit(nonce);
 }else{
  const h=emergencyHandover(f,settings),nominated=await h.nominate();
  assert.equal(nominated.status,200,await nominated.text());
  submit=async()=>h.submit();
 }
 const binding={operationId:randomUUID(),installationKey:f.v.installationKey,venueId:f.v.venueId,environment:'production',
  organisationId:f.v.organisationId,legalBusinessId:f.v.legalBusinessId},registrations=new RegistrationStore(f.db.pool);
 await registrations.start(binding);await registrations.approveCloud(binding,f.v.accountId);await registrations.approveLocal(binding,randomUUID());
 const holder=await f.db.secondPool.connect();
 try{
  await holder.query('BEGIN');await holder.query('SELECT id FROM venues WHERE id=$1 FOR NO KEY UPDATE',[f.v.venueId]);
  const pid=(await holder.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  const approval=registrations.complete(binding);void approval.catch(()=>{});
  const approving=await blocked(f,pid);
  const move=submit();await blocked(f,approving);
  await holder.query('COMMIT');
  const [approved,response]=await Promise.all([approval,move]);
  assert.equal(approved.installationId,f.v.installationId);
  assert.equal(response.status,200,await response.clone().text());
  assert.equal(await backups.owner(),(await response.json()).installationId);
 }finally{await holder.query('ROLLBACK');holder.release();}
});
test('a planned move takes the backups along in test venue mode too',async t=>{
 const f=await fixture('test-venue-levels');t.after(()=>f.db.close());
 await startGuestMenuTrial(f.db.pool,f.v);await f.store.provision(f.v.installationId,f.cellId,f.key);
 const backups=await backedUp(f),h=plannedHandover(f,{captures:backups.captures});
 const challenge=await h.challenge();assert.equal(challenge.status,200,await challenge.clone().text());
 const moved=await h.submit((await challenge.json()).nonce);assert.equal(moved.status,200,await moved.clone().text());
 assert.equal(await backups.owner(),(await moved.json()).installationId);
});

for(const access of [true,false])test(`an emergency move takes a live venue's backups to the new box with outside access ${access?'on':'off'}`,async t=>{
 const f=await fixture();t.after(()=>f.db.close());
 const {cell,backups,settings}=await liveVenue(f);
 const original=access?await f.store.provision(f.v.installationId,cell.id,f.key):undefined;
 // The box keeps the assigned staff name while the portal shows the owner's own.
 await f.db.pool.query("UPDATE remote_hostnames SET hostname='staff.cafe.example.test' WHERE kind='staff'");
 const h=emergencyHandover(f,settings),off=createAccountApp({...h.options,emergencyHandover:false});
 assert.equal((await h.nominate(off)).status,401);
 const nominated=await h.nominate();
 assert.equal(nominated.status,200,await nominated.text());
 assert.equal((await h.submit(off)).status,404);
 const response=await h.submit();
 assert.equal(response.status,200,await response.clone().text());
 const moved=await response.json();
 assert.notEqual(moved.installationId,f.v.installationId);
 assert.deepEqual(moved,{installationId:moved.installationId,venueId:f.v.venueId,
  ...(original&&{placement:{...original,installationId:moved.installationId,peerPublicKey:h.spare.tunnelPublicKey}})});
 assert.equal(await backups.owner(),moved.installationId);
 const {rows}=await f.db.pool.query('SELECT installation_id FROM remote_placements');
 assert.deepEqual(rows,access?[{installation_id:moved.installationId}]:[]);
 const repeat=await h.submit(createAccountApp({...h.options,pool:f.db.secondPool}));
 assert.equal(repeat.status,200,await repeat.clone().text());
 assert.deepEqual(await repeat.json(),moved);
 const retired=await h.post('renew',f.v.proof('renew'));
 assert.equal(retired.status,403);
 assert.deepEqual(await retired.json(),{error:'revoked',emergencyChart:h.chart});
});
test('a live venue refuses a spare its box did not name in the last 24 hours',async t=>{
 const f=await fixture();t.after(()=>f.db.close());
 const {cell,backups,settings}=await liveVenue(f);
 await f.store.provision(f.v.installationId,cell.id,f.key);
 const h=emergencyHandover(f,settings);
 let now=Date.now();t.mock.method(Date,'now',()=>now);
 assert.equal((await h.submit()).status,403);
 const nominated=await h.nominate();
 assert.equal(nominated.status,200,await nominated.text());
 assert.equal((await emergencyHandover(f,settings).submit()).status,401);
 now+=86_400_000;
 assert.equal((await h.submit()).status,403);
 assert.equal(await backups.owner(),f.v.installationId);
 assert.deepEqual((await f.db.pool.query('SELECT id FROM installations WHERE revoked_at IS NULL')).rows,[{id:f.v.installationId}]);
 now-=1;
 assert.equal((await h.submit()).status,200);
});
test('an emergency move takes the backups along in test venue mode too',async t=>{
 const f=await fixture('test-venue-levels');t.after(()=>f.db.close());
 await startGuestMenuTrial(f.db.pool,f.v);await f.store.provision(f.v.installationId,f.cellId,f.key);
 const backups=await backedUp(f),h=emergencyHandover(f,{captures:backups.captures});
 assert.equal((await h.nominate()).status,200);
 const moved=await h.submit();assert.equal(moved.status,200,await moved.clone().text());
 assert.equal(await backups.owner(),(await moved.json()).installationId);
});
test('a planned move refuses the wrong venue, signer or nonce and leaves the original placement intact',async()=>{
 const f=await fixture('test-venue-levels');try{
  await startGuestMenuTrial(f.db.pool,f.v);
  await f.store.provision(f.v.installationId,f.cellId,f.key);
  const h=plannedHandover(f),forged=generateKeyPairSync('ed25519').privateKey;
  assert.equal((await h.post('/challenge',['planned-handover-challenge',h.successorKey],h.app,forged)).status,401);
  assert.equal((await h.post('/challenge',['planned-handover-challenge',h.successorKey],
   createAccountApp({...h.options,plannedHandover:false}))).status,503);
  const challenge=await h.challenge();assert.equal(challenge.status,200,await challenge.clone().text());
  const {nonce}=await challenge.json();
  assert.equal((await h.post('',['planned-handover-submit',h.confirm(nonce,{venueId:randomUUID()})])).status,401);
  assert.equal((await h.post('',['planned-handover-submit',h.confirm(nonce)],h.app,forged)).status,401);
  const otherSuccessor=plannedHandover(f);
  assert.equal((await otherSuccessor.submit(nonce,h.app)).status,409);
  assert.deepEqual((await f.store.manifest(f.cellId,Date.now())).routes.map(route=>route.installationId),[f.v.installationId]);
  assert.equal((await f.db.pool.query('SELECT count(*)::int AS n FROM installations')).rows[0].n,1);
 }finally{await f.db.close();}
});
test('a planned handover challenge leaves the source box renewal allowance available',async()=>{
 const f=await fixture('test-venue-levels');try{
  const limiter=new AccountRateLimiter(f.db.pool,f.db.rateKey);
  const rule={scope:'installation-key',subject:f.v.installationId,limit:30,windowSeconds:60};
  for(let n=0;n<29;n++)assert.equal((await limiter.consume([rule])).allowed,true);
  const h=plannedHandover(f),challenge=await h.challenge();assert.equal(challenge.status,200,await challenge.clone().text());
  const renewed=await h.app.request(origin+'/api/installations/renew',{method:'POST',headers:{'content-type':'application/json'},
   body:JSON.stringify(f.v.proof('renew'))},{incoming:{socket:{remoteAddress:'203.0.113.1'}}} as HttpBindings);
  assert.equal(renewed.status,200,await renewed.clone().text());
 }finally{await f.db.close();}
});
test('a planned handover challenge waits when the source challenge allowance is full',async()=>{
 const f=await fixture('test-venue-levels');try{
  const limiter=new AccountRateLimiter(f.db.pool,f.db.rateKey);
  const rule={scope:'planned-handover-challenge',subject:f.v.installationId,limit:30,windowSeconds:60};
  for(let n=0;n<30;n++)assert.equal((await limiter.consume([rule])).allowed,true);
  const response=await plannedHandover(f).challenge();
  assert.equal(response.status,429,await response.clone().text());
  assert.ok(Number(response.headers.get('Retry-After'))>0);
 }finally{await f.db.close();}
});
test('a planned move cannot revive access that was stopped after the challenge',async()=>{
 const f=await fixture('test-venue-levels');try{
  await startGuestMenuTrial(f.db.pool,f.v);const original=await f.store.provision(f.v.installationId,f.cellId,f.key);
  const h=plannedHandover(f),challenge=await h.challenge();assert.equal(challenge.status,200,await challenge.clone().text());
  await f.db.pool.query("UPDATE installation_services SET state='unconfigured' WHERE installation_id=$1 AND service='remote_access'",[f.v.installationId]);
  const response=await h.submit((await challenge.json()).nonce);assert.equal(response.status,200,await response.clone().text());
  const moved=await response.json();assert.notEqual(moved.installationId,f.v.installationId);
  assert.deepEqual(moved,{installationId:moved.installationId,venueId:f.v.venueId});
  assert.deepEqual((await f.store.manifest(f.cellId,Date.now())).routes,[]);
  assert.deepEqual((await f.db.pool.query("SELECT state,configuration FROM installation_services WHERE installation_id=$1 AND service='remote_access'",[moved.installationId])).rows,
   [{state:'unconfigured',configuration:{}}]);
  assert.deepEqual((await f.db.pool.query('SELECT id FROM installations WHERE revoked_at IS NULL')).rows,[{id:moved.installationId}]);
  assert.equal((await f.store.provision(moved.installationId,f.cellId,h.tunnelKey)).publicHostname,original.publicHostname);
 }finally{await f.db.close();}
});
test('a planned move refuses while the source has a staged cell move',async()=>{
 const f=await fixture('test-venue-levels');try{
  await startGuestMenuTrial(f.db.pool,f.v);await f.store.provision(f.v.installationId,f.cellId,f.key);
  const target={...f.cell,id:randomUUID(),subnet:18,suffix:'second.example.test',publicKey:peer()};
  await f.store.createCell(target);
  const {rows:[current]}=await f.db.pool.query('SELECT configuration_revision FROM installations WHERE id=$1',[f.v.installationId]);
  await f.store.stageMove({operationId:randomUUID(),installationId:f.v.installationId,targetCellId:target.id,
   targetPeerPublicKey:peer(),expectedRevision:current.configuration_revision});
  const h=plannedHandover(f),challenge=await h.challenge();assert.equal(challenge.status,200,await challenge.clone().text());
  const denied=await h.submit((await challenge.json()).nonce);assert.equal(denied.status,403,await denied.clone().text());
  assert.deepEqual((await f.store.manifest(f.cellId,Date.now())).routes.map(route=>route.installationId),[f.v.installationId]);
 }finally{await f.db.close();}
});
test('a planned move that expires while waiting for the venue lock rolls back',async t=>{
 const f=await fixture('test-venue-levels'),holder=await f.db.secondPool.connect();let pending:Promise<Response>|undefined;
 try{
  let elapsed=100;t.mock.method(performance,'now',()=>elapsed);
  await startGuestMenuTrial(f.db.pool,f.v);await f.store.provision(f.v.installationId,f.cellId,f.key);
  const h=plannedHandover(f),challenge=await h.challenge();assert.equal(challenge.status,200,await challenge.clone().text());
  const {nonce}=await challenge.json();
  await holder.query('BEGIN');await holder.query('SELECT id FROM venues WHERE id=$1 FOR NO KEY UPDATE',[f.v.venueId]);
  const pid=(await holder.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  pending=h.submit(nonce);await blocked(f,pid);elapsed+=15_001;await holder.query('COMMIT');
  assert.equal((await pending).status,409);
  assert.deepEqual((await f.store.manifest(f.cellId,Date.now())).routes.map(route=>route.installationId),[f.v.installationId]);
 }finally{await holder.query('ROLLBACK');holder.release();await pending?.catch(()=>{});await f.db.close();}
});
test('a repeated planned move reads the committed replacement after account restart',async()=>{
 const f=await fixture('test-venue-levels');try{
  await startGuestMenuTrial(f.db.pool,f.v);await f.store.provision(f.v.installationId,f.cellId,f.key);
  const h=plannedHandover(f),challenge=await h.challenge();assert.equal(challenge.status,200,await challenge.clone().text());
  const {nonce}=await challenge.json();
  const restarted=createAccountApp({...h.options,pool:f.db.secondPool});
  assert.equal((await h.submit(nonce,restarted)).status,409,'a new process cannot make a new move with the old nonce');
  await h.submit(nonce); // The box never received the first response.
  const {rows:[committed]}=await f.db.secondPool.query('SELECT installation_id FROM remote_placements WHERE venue_id=$1',[f.v.venueId]);
  assert.notEqual(committed.installation_id,f.v.installationId);
  const response=await h.submit(nonce,restarted);assert.equal(response.status,200,await response.clone().text());
  const {installationId}=await response.json();assert.equal(installationId,committed.installation_id);
 const different=await h.post('',['planned-handover-submit',h.confirm(nonce,{operationId:randomUUID()})],restarted);
 assert.equal(different.status,409,'matching keys do not prove a different signed handover committed');
  const changed=await h.post('',['planned-handover-submit',h.confirm(randomBytes(32).toString('base64url'))],restarted);
  assert.equal(changed.status,409,'the same handover ID does not prove a changed confirmation committed');
  assert.equal((await f.db.pool.query('SELECT count(*)::int AS n FROM installations')).rows[0].n,2);
  assert.deepEqual((await f.store.manifest(f.cellId,Date.now())).routes.map(route=>route.installationId),[installationId]);
 }finally{await f.db.close();}
});
test('a repeated planned move stays unresolved when readback takes the venue lock first',async()=>{
 const f=await fixture('test-venue-levels'),holder=await f.db.secondPool.connect();let pending:Promise<Response>|undefined;
 try{
  await startGuestMenuTrial(f.db.pool,f.v);await f.store.provision(f.v.installationId,f.cellId,f.key);
  const h=plannedHandover(f),challenge=await h.challenge();assert.equal(challenge.status,200,await challenge.clone().text());
  const {nonce}=await challenge.json();
  await holder.query('BEGIN');await holder.query('SELECT id FROM organisations WHERE id=$1 FOR UPDATE',[f.v.organisationId]);
  const pid=(await holder.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  pending=h.submit(nonce);await blocked(f,pid);
  const readback=await h.submit(nonce);assert.equal(readback.status,503,await readback.clone().text());
  assert.equal(readback.headers.get('retry-after'),'1');
  await holder.query('COMMIT');assert.equal((await pending).status,200);
 }finally{await holder.query('ROLLBACK');holder.release();await pending?.catch(()=>{});await f.db.close();}
});
test('a repeated planned move waits for the venue write and returns the same committed placement',async()=>{
 const f=await fixture('test-venue-levels'),holder=await f.db.secondPool.connect();
 let first:Promise<Response>|undefined,repeat:Promise<Response>|undefined;
 try{
  await startGuestMenuTrial(f.db.pool,f.v);await f.store.provision(f.v.installationId,f.cellId,f.key);
  const h=plannedHandover(f),challenge=await h.challenge();assert.equal(challenge.status,200,await challenge.clone().text());
  const {nonce}=await challenge.json();
  await holder.query('BEGIN');await holder.query('SELECT id FROM installations WHERE id=$1 FOR UPDATE',[f.v.installationId]);
  const pid=(await holder.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  first=h.submit(nonce);const writer=await blocked(f,pid);
  repeat=h.submit(nonce);await blocked(f,writer);
  await holder.query('COMMIT');
  const [submitted,retried]=await Promise.all([first,repeat]);
  assert.equal(submitted.status,200,await submitted.clone().text());assert.equal(retried.status,200,await retried.clone().text());
  assert.deepEqual(await retried.json(),await submitted.json());
 }finally{await holder.query('ROLLBACK');holder.release();await Promise.allSettled([first,repeat]);await f.db.close();}
});
async function untouched(f:Fixture){
 assert.equal((await f.db.pool.query('SELECT count(*)::int AS n FROM remote_placements')).rows[0].n,0);
 assert.equal((await f.db.pool.query('SELECT count(*)::int AS n FROM remote_hostnames')).rows[0].n,0);
 assert.equal((await f.db.pool.query('SELECT count(*)::int AS used FROM remote_placements WHERE cell_id=$1',[f.cellId])).rows[0].used,0);
 assert.equal((await f.db.pool.query('SELECT configuration_revision FROM installations WHERE id=$1',[f.v.installationId])).rows[0].configuration_revision,f.revision);
 assert.deepEqual((await f.db.pool.query("SELECT state,configuration FROM installation_services WHERE installation_id=$1 AND service='remote_access'",[f.v.installationId])).rows,[{state:'unconfigured',configuration:{}}]);
}
test('the configured box allocates once and concurrent fresh-proof retries return the existing three-service view',async()=>{
 const f=await fixture();try{
  const responses=await Promise.all([f.post(),f.post()]);for(const r of responses)assert.equal(r.status,200,await r.clone().text());
  const [a,b]=await Promise.all(responses.map(r=>r.json()));assert.deepEqual(a,b);assert.equal(a.revision,1);assert.equal(a.installationId,f.v.installationId);assert.equal(a.lease,undefined);
  assert.deepEqual(a.services.map((s:{service:string})=>s.service),['continuous_backup','remote_access','retained_snapshots']);
  const remote=a.services[1];assert.equal(remote.state,'provisioning');
  assert.deepEqual(remote.configuration,{version:1,installationId:f.v.installationId,venueId:f.v.venueId,cellId:f.cellId,
   address:'10.77.17.2',port:443,peerPublicKey:f.key,gatewayPublicKey:f.cell.publicKey,endpoint:'gateway.example.test:51820',
   staffHostname:`staff-v-${f.v.venueId}.cell.example.test`,publicHostname:`v-${f.v.venueId}.cell.example.test`});
  assert.equal((await f.db.pool.query('SELECT count(*)::int AS used FROM remote_placements WHERE cell_id=$1',[f.cellId])).rows[0].used,1);
  assert.deepEqual(await f.store.provision(f.v.installationId,f.cellId,f.key),Object.fromEntries(Object.entries(remote.configuration).filter(([key])=>key!=='version')));
  const changed=await f.request(f.proof({peerPublicKey:peer()}));assert.equal(changed.status,409);assert.deepEqual(await changed.json(),{error:'placement_conflict'});
  assert.equal(responses[0]!.headers.get('cache-control'),'no-store');
 }finally{await f.db.close();}
});
test('a preparation box gets its public menu name from the production DNS zone',async t=>{
 const f=await fixture();t.after(()=>f.db.close());
 const production=randomUUID();
 await f.store.createCell({...f.cell,id:production,environment:'production',subnet:18,
  suffix:'real-cell.example.test',zone:'menus.example.test',publicKey:peer()});
 await f.db.pool.query("UPDATE venues SET venue_kind='preparation' WHERE id=$1",[f.v.venueId]);

 const app=createAccountApp({...f.options,tunnelProvision:{mode:'customer',cells:{cellId:production}}});
 const response=await f.request(f.proof(),app);
 assert.equal(response.status,200,await response.clone().text());
 const view=await response.json();
 const configuration=view.services.find((service:{service:string})=>service.service==='remote_access').configuration;
 const menuName=`v-${f.v.venueId}.menus.example.test`;
 assert.equal(configuration.publicHostname,menuName);
 assert.equal(configuration.cellId,production);
 assert.deepEqual((await f.db.pool.query("SELECT hostname,assigned_hostname FROM remote_hostnames WHERE venue_id=$1 AND kind='public'",[f.v.venueId])).rows,
  [{hostname:menuName,assigned_hostname:menuName}]);
});

test('a replacement preparation box is told its assigned staff name while the portal shows the owner\'s own',async t=>{
 const f=await fixture();t.after(()=>f.db.close());
 await f.db.pool.query("UPDATE venues SET venue_kind='preparation' WHERE id=$1",[f.v.venueId]);
 const prior=await f.store.provision(f.v.installationId,f.cellId,f.key);
 await f.db.pool.query("UPDATE remote_hostnames SET hostname='staff.cafe.example' WHERE venue_id=$1 AND kind='staff'",[f.v.venueId]);
 await f.db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[f.v.installationId]);
 const key=generateKeyPairSync('ed25519'),installationKey=key.publicKey.export({type:'spki',format:'der'}).toString('base64url'),registration=new RegistrationStore(f.db.pool);
 const binding={operationId:randomUUID(),installationKey,venueId:f.v.venueId,environment:'test',organisationId:f.v.organisationId,legalBusinessId:f.v.legalBusinessId};
 await registration.start(binding);await registration.approveCloud(binding,f.v.accountId);await registration.approveLocal(binding,randomUUID());
 const {installationId}=await registration.complete(binding),now=Date.now();
 const lease=f.issuer.issue({origin,leaseId:randomUUID(),installationId,venueId:f.v.venueId,environment:'test',publicKey:installationKey,issuedAt:now,expiresAt:now+60000});
 const payload=encodeMachine({origin,action:'tunnel-provision',installationId,operationId:randomUUID(),issuedAt:now,lease:JSON.stringify(lease),body:JSON.stringify({peerPublicKey:peer()})});
 const app=createAccountApp({...f.options,tunnelProvision:{mode:'customer',cells:{cellId:f.cellId}}});
 const response=await f.request({payload:payload.toString('base64url'),signature:sign(null,payload,key.privateKey).toString('base64url')},app);
 assert.equal(response.status,200,await response.clone().text());
 assert.equal((await response.json()).services[1].configuration.staffHostname,prior.staffHostname);
});

test('a pinned preparation box still provisions in a test deployment without a production DNS zone',async t=>{
 const f=await fixture();t.after(()=>f.db.close());
 await f.db.pool.query("UPDATE venues SET venue_kind='preparation' WHERE id=$1",[f.v.venueId]);
 const customer=createAccountApp({...f.options,tunnelProvision:{mode:'customer',cells:{cellId:randomUUID()}}});
 const unavailable=await f.request(f.proof(),customer);
 assert.equal(unavailable.status,503);
 assert.equal(unavailable.headers.get('retry-after'),'1');
 const response=await f.post();
 assert.equal(response.status,200,await response.clone().text());
 assert.equal((await response.json()).services[1].configuration.publicHostname,`v-${f.v.venueId}.cell.example.test`);
});

test('ordinary Cloud provisions customer boxes on one gateway and refuses engineer boxes',async t=>{
 const f=await fixture();t.after(()=>f.db.close());
 const production={...f.cell,id:randomUUID(),environment:'production',subnet:18,suffix:'menus.example.test',publicKey:peer()};
 await f.store.createCell(production);
 const app=createAccountApp({...f.options,tunnelProvision:{mode:'customer',cells:{cellId:production.id}}});

 const engineer=await connectedVenue(f.db,f.issuer,origin);
 const denied=await f.request(engineer.proof('tunnel-provision',{peerPublicKey:peer()},randomUUID(),engineer.lease),app);
 assert.equal(denied.status,403);
 assert.deepEqual(await denied.json(),{error:'permission_denied'});
 assert.equal((await f.db.pool.query('SELECT count(*)::int AS n FROM remote_placements')).rows[0].n,0);

 const {rows:[demoVenue]}=await f.db.pool.query<{demo_expires_at:Date}>(`UPDATE venues
  SET venue_kind='demo',demo_account_id=$2,demo_expires_at=clock_timestamp()+interval '1 month'
  WHERE id=$1 RETURNING demo_expires_at`,[engineer.venueId,engineer.accountId]);
 assert.ok(demoVenue);
 const demo=await f.request(engineer.proof('tunnel-provision',{peerPublicKey:peer()},randomUUID(),engineer.lease),app);
 assert.equal(demo.status,200,await demo.clone().text());
 const demoView=await demo.json();
 assert.equal(demoView.demoExpiresAt,demoVenue.demo_expires_at.toISOString());
 assert.equal(demoView.services[1].configuration.cellId,production.id);

 await f.db.pool.query("UPDATE venues SET venue_kind='preparation' WHERE id=$1",[f.v.venueId]);
 const preparation=await f.request(f.proof(),app);
 assert.equal(preparation.status,200,await preparation.clone().text());
 const preparationView=await preparation.json();
 assert.equal(preparationView.services[1].configuration.cellId,production.id);
 assert.equal(Object.hasOwn(preparationView,'demoExpiresAt'),false);

 const older=await connectedVenue(f.db,f.issuer,origin),olderKey=peer();
 await f.store.provision(older.installationId,f.cellId,olderKey);
 await f.db.pool.query("UPDATE venues SET venue_kind='preparation' WHERE id=$1",[older.venueId]);
 const retry=await f.request(older.proof('tunnel-provision',{peerPublicKey:olderKey},randomUUID(),older.lease),app);
 assert.equal(retry.status,409);
 assert.deepEqual(await retry.json(),{error:'placement_conflict'});

 const real=await connectedVenue(f.db,f.issuer,origin),now=Date.now();
 await f.db.pool.query("UPDATE venues SET environment='production' WHERE id=$1",[real.venueId]);
 const lease=f.issuer.issue({origin,leaseId:randomUUID(),installationId:real.installationId,venueId:real.venueId,environment:'production',
  publicKey:real.installationKey,issuedAt:now,expiresAt:now+60000});
 const response=await f.request(real.proof('tunnel-provision',{peerPublicKey:peer()},randomUUID(),lease),app);
 assert.equal(response.status,200,await response.clone().text());
 assert.equal((await response.json()).services[1].configuration.cellId,production.id);
});

test('only the signed production pilot box provisions once',async t=>{
 const f=await fixture();t.after(()=>f.db.close());
 const productionCell={...f.cell,id:randomUUID(),environment:'production',subnet:18,suffix:'production-cell.example.test',publicKey:peer()};
 await f.store.createCell(productionCell);
 const asProduction=async(venueId:string)=>f.db.pool.query("UPDATE venues SET environment='production' WHERE id=$1",[venueId]);
 await asProduction(f.v.venueId);
 const app=(cellId=productionCell.id)=>createAccountApp({...f.options,productionGuestMenuVenueId:f.v.venueId,
  tunnelProvision:{mode:'production',venueId:f.v.venueId,cellId}});
 assert.throws(()=>createAccountApp({...f.options,productionGuestMenuVenueId:randomUUID(),
  tunnelProvision:{mode:'production',venueId:f.v.venueId,cellId:productionCell.id}}),/production_tunnel_invalid/);
 const target=app();
 const now=Date.now();
 const lease=(overrides:Partial<Parameters<typeof f.issuer.issue>[0]>={})=>f.issuer.issue({
  origin,leaseId:randomUUID(),installationId:f.v.installationId,venueId:f.v.venueId,environment:'production',
  publicKey:f.v.installationKey,issuedAt:now,expiresAt:now+60000,...overrides});
 const other=await connectedVenue(f.db,f.issuer,origin);
 await asProduction(other.venueId);
 const otherLease=lease({installationId:other.installationId,venueId:other.venueId,publicKey:other.installationKey});
 const otherProof=()=>other.proof('tunnel-provision',{peerPublicKey:peer()},randomUUID(),otherLease);
 const productionProof=()=>f.proof(undefined,lease());
 assert.equal((await f.request(otherProof(),target)).status,403);
 for(const wrong of [f.v.lease,lease({installationId:other.installationId}),lease({venueId:other.venueId}),
  lease({publicKey:other.installationKey}),lease({issuedAt:now-60000,expiresAt:now-1000})]){
  assert.equal((await f.request(f.proof(undefined,wrong),target)).status,401);
 }
 await f.db.pool.query("UPDATE venues SET environment='test' WHERE id=$1",[f.v.venueId]);
 assert.equal((await f.request(f.proof(),target)).status,403);
 await asProduction(f.v.venueId);
 for(const cellId of [f.cellId,randomUUID()]){
  const response=await f.request(productionProof(),app(cellId));
  assert.equal(response.status,503);assert.deepEqual(await response.json(),{error:'temporarily_unavailable'});
 }
 await untouched(f);
 const usedAddresses=async()=>Number((await f.db.pool.query('SELECT count(*)::int AS used FROM remote_placements WHERE cell_id=$1',[productionCell.id])).rows[0].used);
 assert.equal(await usedAddresses(),0);

 const first=await f.request(productionProof(),target);
 assert.equal(first.status,200,await first.clone().text());
 const view=await first.json();
 assert.equal(view.revision,1);assert.equal(view.lease,undefined);
 assert.deepEqual(view.services.map((s:{service:string})=>s.service),['continuous_backup','remote_access','retained_snapshots']);
 assert.deepEqual(view.services[1],{service:'remote_access',state:'provisioning',health:'unknown',failure:null,observedAt:null,configuration:{
  version:1,installationId:f.v.installationId,venueId:f.v.venueId,cellId:productionCell.id,address:'10.77.18.2',port:443,
  peerPublicKey:f.key,gatewayPublicKey:productionCell.publicKey,endpoint:'gateway.example.test:51820',
  staffHostname:`staff-v-${f.v.venueId}.production-cell.example.test`,publicHostname:`v-${f.v.venueId}.production-cell.example.test`,
 }});
 const retry=await f.request(productionProof(),target);
 assert.equal(retry.status,200);assert.deepEqual(await retry.json(),view);
 const changed=await f.request(f.proof({peerPublicKey:peer()},lease()),target);
 assert.equal(changed.status,409);assert.deepEqual(await changed.json(),{error:'placement_conflict'});

 await f.db.pool.query('UPDATE installations SET revoked_at=clock_timestamp(),superseded_by=$2 WHERE id=$1',[f.v.installationId,other.installationId]);
 await f.db.pool.query('UPDATE installations SET venue_id=$2 WHERE id=$1',[other.installationId,f.v.venueId]);
 const replacementLease=lease({installationId:other.installationId,publicKey:other.installationKey});
 const replacement=await f.request(other.proof('tunnel-provision',{peerPublicKey:peer()},randomUUID(),replacementLease),target);
 assert.equal(replacement.status,200,await replacement.clone().text());
 assert.equal(await usedAddresses(),1);
 assert.deepEqual((await f.db.pool.query('SELECT installation_id FROM remote_placements')).rows,[{installation_id:other.installationId}]);
});

test('automatic mode provisions only eligible signed boxes and preserves a stopped setup on retry',async()=>{
 const f=await fixture('test-venue-levels');try{
  const automatic={mode:'automatic' as const,cellId:f.cellId};
  const app=createAccountApp({...f.options,tunnelProvision:automatic});
  const other=await connectedVenue(f.db,f.issuer,origin),otherKey=peer();
  const postOther=()=>f.request(other.proof('tunnel-provision',{peerPublicKey:otherKey},randomUUID(),other.lease),app);
  const denied=await postOther();assert.equal(denied.status,403,await denied.clone().text());
  assert.deepEqual(await denied.json(),{error:'remote_plan_required'});
  assert.equal((await f.db.pool.query('SELECT count(*)::int AS n FROM remote_placements')).rows[0].n,0);
  const billing=new BillingStore(f.db.pool);
  for(const venue of [f.v,other]){
   const scope={organisationId:venue.organisationId,legalBusinessId:venue.legalBusinessId};
   await billing.execute(scope,event(),{type:'ensure_business'});
   await billing.transition(scope,event(),{type:'start_trial',venueId:venue.venueId,level:'connected',on:new Date().toISOString().slice(0,10)});
  }
  const postFirst=()=>f.request(f.proof(),app);
  const responses=await Promise.all([postFirst(),postFirst(),postOther()]);
  for(const r of responses)assert.equal(r.status,200,await r.clone().text());
  const [first,retry,second]=await Promise.all(responses.map(r=>r.json()));
  assert.deepEqual(retry,first);
  assert.equal(first.installationId,f.v.installationId);assert.equal(second.installationId,other.installationId);
  const remote=(view:typeof first)=>view.services.find((s:{service:string})=>s.service==='remote_access');
  assert.notEqual(remote(first).configuration.address,remote(second).configuration.address);
  assert.equal(remote(second).configuration.staffHostname,`staff-v-${other.venueId}.cell.example.test`);
  assert.equal((await f.db.pool.query('SELECT count(*)::int AS used FROM remote_placements WHERE cell_id=$1',[f.cellId])).rows[0].used,2);
  await f.db.pool.query("UPDATE installation_services SET state='unconfigured' WHERE installation_id=$1 AND service='remote_access'",[f.v.installationId]);
  const stopped=await postFirst();assert.equal(stopped.status,200,await stopped.clone().text());
  assert.equal(remote(await stopped.json()).state,'unconfigured');
 }finally{await f.db.close();}
});
test('automatic tunnel setup cannot start outside test venue levels',async()=>{
 const f=await fixture();try{
  for(const planMode of ['existing','test-free-paid'] as const)
   assert.throws(()=>createAccountApp({...f.options,planMode,tunnelProvision:{mode:'automatic',cellId:f.cellId}}),/invalid_tunnel_provision_configuration/);
 }finally{await f.db.close();}
});
test('disabled and browser requests refuse before parsing; incomplete options cannot start',async()=>{
 const f=await fixture();try{
  const disabled=await f.request({},createAccountApp({...f.options,tunnelProvision:undefined}));assert.equal(disabled.status,503);assert.equal(disabled.headers.get('retry-after'),'1');
  assert.equal((await f.request({},f.app,{origin})).status,403);assert.equal((await f.request({},f.app,{},'GET')).status,405);
  assert.throws(()=>createAccountApp({...f.options,leaseIssuer:undefined}),/tunnel_provision.installation_issuer_required/);
  for(const trial of [{installationId:f.v.installationId},{cellId:f.cellId},{installationId:'bad',cellId:f.cellId},{mode:'unknown',cellId:f.cellId}])
   assert.throws(()=>createAccountApp({...f.options,tunnelProvision:trial as typeof f.options.tunnelProvision}),/invalid_tunnel_provision_configuration/);
  await untouched(f);
 }finally{await f.db.close();}
});
test('bad body, forged proof, foreign box and lease scope cannot allocate',async()=>{
 const f=await fixture();try{
  for(const body of [{peerPublicKey:'bad'},{peerPublicKey:[f.key]},{peerPublicKey:f.key,cellId:f.cellId},{}])assert.equal((await f.request(f.proof(body))).status,400);
  assert.equal((await f.request({...f.proof(),signature:'a'.repeat(86)})).status,401);
  assert.equal((await f.request(f.v.proof('configuration',{},randomUUID(),f.v.lease))).status,401);
  assert.equal((await f.request(f.v.proof('tunnel-provision',{peerPublicKey:f.key}))).status,401);
  const other=await connectedVenue(f.db,f.issuer,origin);
  const foreign=await f.request(other.proof('tunnel-provision',{peerPublicKey:f.key},randomUUID(),other.lease));
  assert.equal(foreign.status,403);assert.deepEqual(await foreign.json(),{error:'permission_denied'});
  assert.equal((await f.request(f.proof(undefined,other.lease))).status,401);
  assert.equal((await f.request({},f.app,{'content-type':'text/plain'})).status,415);
  assert.equal((await f.request({payload:'a'.repeat(17000),signature:'a'})).status,413);
  await untouched(f);
 }finally{await f.db.close();}
});
test('production, supersession, unavailable cells and full cells have explicit refusals',async()=>{
 const f=await fixture();try{
  await f.db.pool.query("UPDATE venues SET environment='production' WHERE id=$1",[f.v.venueId]);assert.equal((await f.post()).status,403);
  await f.db.pool.query("UPDATE venues SET environment='test' WHERE id=$1",[f.v.venueId]);
  const other=await connectedVenue(f.db,f.issuer,origin);
  await f.db.pool.query('UPDATE installations SET revoked_at=clock_timestamp(),superseded_by=$2 WHERE id=$1',[f.v.installationId,other.installationId]);assert.equal((await f.post()).status,403);
  await f.db.pool.query('UPDATE installations SET revoked_at=NULL,superseded_by=NULL WHERE id=$1',[f.v.installationId]);
  for(const cellId of [randomUUID(),f.cellId]){
   if(cellId===f.cellId)await fillCell(f.db,cellId);
   const r=await f.request(f.proof(),createAccountApp({...f.options,tunnelProvision:{installationId:f.v.installationId,cellId}}));
   assert.equal(r.status,503);assert.deepEqual(await r.json(),{error:'temporarily_unavailable'});assert.equal(r.headers.get('retry-after'),'1');
  }
  assert.equal((await f.db.pool.query('SELECT count(*)::int AS n FROM remote_placements WHERE installation_id=$1',[f.v.installationId])).rows[0].n,0);
 }finally{await f.db.close();}
});
test('a peer already claimed by another installation returns conflict without consuming an address',async()=>{
 const f=await fixture();try{
  const other=await connectedVenue(f.db,f.issuer,origin);await f.store.provision(other.installationId,f.cellId,f.key);
  const r=await f.post();assert.equal(r.status,409);assert.deepEqual(await r.json(),{error:'placement_conflict'});
  assert.equal((await f.db.pool.query('SELECT count(*)::int AS used FROM remote_placements WHERE cell_id=$1',[f.cellId])).rows[0].used,1);
  assert.equal((await f.db.pool.query('SELECT count(*)::int AS n FROM remote_placements WHERE installation_id=$1',[f.v.installationId])).rows[0].n,0);
 }finally{await f.db.close();}
});
test('invalid proofs share the installation-IP cap and disabled calls retain the all-IP cap',async()=>{
 const f=await fixture();try{
  const bad={...f.proof(),signature:'a'.repeat(86)};
  for(let i=0;i<60;i++)assert.equal((await f.request(bad)).status,401);
  assert.equal((await f.request(bad)).status,429);
  const disabled=createAccountApp({...f.options,tunnelProvision:undefined});
  for(let i=61;i<120;i++)assert.equal((await f.request({},disabled)).status,503);
  const r=await f.request({},disabled);assert.equal(r.status,429);assert.ok(Number(r.headers.get('retry-after'))>0);await untouched(f);
 }finally{await f.db.close();}
});
test('a same-key existing-mode reply preserves the configuration cleared by a real plan change',async()=>{
 const f=await fixture();try{
  assert.equal((await f.post()).status,200);
  const plans=new OrganisationPlanStore(f.db.pool);await plans.set(f.v.organisationId,'paid');await plans.set(f.v.organisationId,'free');
  const r=await f.post();assert.equal(r.status,200);const reply=await r.json();assert.equal(reply.revision,3);
  const remote=reply.services.find((s:{service:string})=>s.service==='remote_access');assert.equal(remote.state,'unconfigured');assert.deepEqual(remote.configuration,{});
  assert.equal((await f.db.pool.query('SELECT count(*)::int AS used FROM remote_placements WHERE cell_id=$1',[f.cellId])).rows[0].used,1);
 }finally{await f.db.close();}
});
test('signed bodies and lease strings must keep their canonical JSON bytes',async()=>{
 const f=await fixture();try{
  const body={peerPublicKey:f.key};
  const noncanonical=f.v.proof('tunnel-provision',body,randomUUID(),f.v.lease,undefined,Date.now(),{lease:' '+JSON.stringify(f.v.lease)});
  assert.equal((await f.request(noncanonical)).status,401);
  const whitespace=f.v.proof('tunnel-provision',body,randomUUID(),f.v.lease,' '+JSON.stringify(body));
  assert.equal((await f.request(whitespace)).status,400);await untouched(f);
 }finally{await f.db.close();}
});
test('execution binds the signed installation even without preliminary HTTP authentication',async()=>{
 const f=await fixture();try{
  const machine=new TunnelProvisionMachine(f.db.pool,f.issuer,origin,f.options.tunnelProvision);
  const wrong=f.v.proof('tunnel-provision',{peerPublicKey:f.key},randomUUID(),f.v.lease,undefined,Date.now(),{installationId:randomUUID()});
  await assert.rejects(()=>machine.execute(wrong),{code:'invalid_proof'});await untouched(f);
 }finally{await f.db.close();}
});
async function blocked(f:Fixture,pid:number){
 const end=Date.now()+10000;while(Date.now()<end){
  const {rows:[waiting]}=await f.db.secondPool.query<{pid:number}>('SELECT pid FROM pg_stat_activity WHERE application_name=$1 AND $2=ANY(pg_blocking_pids(pid))',[f.db.schema,pid]);
  if(waiting)return waiting.pid;
  await delay(10);
 }assert.fail('the signed provision never reached its controlled database lock');
}
for(const change of ['key','venue','environment','revoked'] as const)test(`an installation wait rejects changed ${change} without allocation`,async()=>{
 const f=await fixture(),holder=await f.db.secondPool.connect();let pending:Promise<Response>|undefined;
 try{
  const other=change==='venue'?await connectedVenue(f.db,f.issuer,origin):undefined;
  await holder.query('BEGIN');await holder.query('SELECT id FROM installations WHERE id=$1 FOR UPDATE',[f.v.installationId]);
  const pid=(await holder.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;pending=f.post();await blocked(f,pid);
  if(change==='key')await holder.query('UPDATE installations SET public_key=$2 WHERE id=$1',[f.v.installationId,generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'der'}).toString('base64url')]);
  if(change==='revoked')await holder.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[f.v.installationId]);
  if(change==='environment')await holder.query("UPDATE venues SET environment='production' WHERE id=$1",[f.v.venueId]);
  if(other){await holder.query('UPDATE installations SET revoked_at=clock_timestamp(),superseded_by=$2 WHERE id=$1',[other.installationId,f.v.installationId]);await holder.query('UPDATE installations SET venue_id=$2 WHERE id=$1',[f.v.installationId,other.venueId]);}
  await holder.query('COMMIT');const r=await pending;assert.equal(r.status,change==='key'?401:403,await r.clone().text());await untouched(f);
 }finally{await holder.query('ROLLBACK');holder.release();await pending?.catch(()=>{});await f.db.close();}
});
for(const change of ['environment','expiry','unchanged'] as const)test(`a peer-key wait checks ${change} at commit`,async()=>{
 const f=await fixture(),holder=await f.db.secondPool.connect();let pending:Promise<Response>|undefined;
 try{
  await holder.query('BEGIN');await holder.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[f.key]);
  const pid=(await holder.query('SELECT pg_backend_pid() AS pid')).rows[0].pid,now=Date.now(),expiresAt=now+1500;
  const lease=change==='expiry'?f.issuer.issue({origin,leaseId:randomUUID(),installationId:f.v.installationId,venueId:f.v.venueId,environment:'test',publicKey:f.v.installationKey,issuedAt:now,expiresAt}):f.v.lease;
  pending=f.request(f.proof(undefined,lease));await blocked(f,pid);
  if(change==='environment')await holder.query("UPDATE venues SET environment='production' WHERE id=$1",[f.v.venueId]);
  if(change==='expiry')await delay(Math.max(0,expiresAt-Date.now()+20));
  await holder.query('COMMIT');const r=await pending;assert.equal(r.status,change==='unchanged'?200:change==='expiry'?401:403,await r.clone().text());
  if(change!=='unchanged')await untouched(f);
 }finally{await holder.query('ROLLBACK');holder.release();await pending?.catch(()=>{});await f.db.close();}
});
test('same-key setup restoration rolls back when the proof expires during the cell wait',async()=>{
 const f=await fixture('test-free-paid'),holder=await f.db.secondPool.connect();let pending:Promise<Response>|undefined;
 try{
  assert.equal((await f.post()).status,200);await f.db.pool.query("UPDATE installation_services SET state='unconfigured',configuration='{}' WHERE installation_id=$1 AND service='remote_access'",[f.v.installationId]);
  await holder.query('BEGIN');await holder.query('SELECT id FROM remote_cells WHERE id=$1 FOR UPDATE',[f.cellId]);
  const pid=(await holder.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  pending=f.request(f.proof(undefined,undefined,Date.now()-58500));await blocked(f,pid);await delay(1600);await holder.query('COMMIT');
  assert.equal((await pending).status,401);
  assert.deepEqual((await f.db.pool.query("SELECT state,configuration FROM installation_services WHERE installation_id=$1 AND service='remote_access'",[f.v.installationId])).rows,[{state:'unconfigured',configuration:{}}]);
  assert.equal((await f.db.pool.query('SELECT configuration_revision FROM installations WHERE id=$1',[f.v.installationId])).rows[0].configuration_revision,f.revision+1);
 }finally{await holder.query('ROLLBACK');holder.release();await pending?.catch(()=>{});await f.db.close();}
});
test('revocation during the plan wait keeps the refusal generic',async()=>{
 const f=await fixture('test-venue-levels'),holder=await f.db.secondPool.connect();let pending:Promise<Response>|undefined;
 try{
  const app=createAccountApp({...f.options,tunnelProvision:{mode:'automatic',cellId:f.cellId}});
  await holder.query('BEGIN');await holder.query('SELECT id FROM organisations WHERE id=$1 FOR UPDATE',[f.v.organisationId]);
  const pid=(await holder.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  pending=f.request(f.proof(),app);await blocked(f,pid);
  await holder.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[f.v.installationId]);await holder.query('COMMIT');
  const denied=await pending;assert.equal(denied.status,403);assert.deepEqual(await denied.json(),{error:'permission_denied'});
 }finally{await holder.query('ROLLBACK');holder.release();await pending?.catch(()=>{});await f.db.close();}
});
test('the selected plan mode refuses a paid permission withdrawn during its policy wait',async()=>{
 const f=await fixture('test-free-paid'),holder=await f.db.secondPool.connect();let pending:Promise<Response>|undefined;
 try{
  await holder.query('BEGIN');await holder.query("UPDATE organisations SET service_plan='free' WHERE id=$1",[f.v.organisationId]);
  const pid=(await holder.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;pending=f.post();await blocked(f,pid);await holder.query('COMMIT');
  const denied=await pending;assert.equal(denied.status,403);assert.deepEqual(await denied.json(),{error:'remote_plan_required'});await untouched(f);
 }finally{await holder.query('ROLLBACK');holder.release();await pending?.catch(()=>{});await f.db.close();}
});
test('the native listener forwards the configured trial and shares the installation request limit',async()=>{
 const f=await fixture();let running:Awaited<ReturnType<typeof startAccountServer>>|undefined;
 try{
  running=await startAccountServer({...f.options,host:'127.0.0.1',port:0});const bound=running.server.address();assert.ok(bound&&typeof bound!=='string');
  const r=await new Promise<{status:number;body:string}>((resolve,reject)=>{
   const req=httpRequest({hostname:'127.0.0.1',port:bound.port,path,method:'POST',timeout:5000,headers:{host:'cloud.example.test','content-type':'application/json'}},res=>{
    let body='';res.on('data',part=>{body+=part;});res.once('error',reject);res.once('end',()=>resolve({status:res.statusCode!,body}));
   });req.once('error',reject);req.once('timeout',()=>req.destroy(new Error('tunnel listener timeout')));req.end(JSON.stringify(f.proof()));
  });assert.equal(r.status,200,r.body);
  for(let i=1;i<30;i++)assert.equal((await f.post()).status,200);
  const limited=await f.post();assert.equal(limited.status,429);assert.ok(Number(limited.headers.get('retry-after'))>0);
 }finally{await running?.close();await f.db.close();}
});
