import assert from 'node:assert/strict';
import {test} from 'node:test';
import {generateKeyPairSync,randomUUID,randomBytes} from 'node:crypto';
import {GatewayAuthority} from '../src/authority.ts';
import {signManifest,type GatewayManifest} from '../src/manifest.ts';
import {routeBinding} from '../src/forward-report.ts';
import {renderHaproxy,renderWireGuard} from '../src/config.ts';
const keys=generateKeyPairSync('ed25519'),cellId=randomUUID(),gatewayId=randomUUID(),now=1_000_000;
const route={installationId:randomUUID(),venueId:randomUUID(),staffHostname:'staff.sol.example.test',publicHostnames:['sol.example.test'],address:'10.77.0.2',port:443,peerPublicKey:randomBytes(32).toString('base64')};
const v1:GatewayManifest={version:1,audience:'waitron-cloud-gateway',cellId,sequence:1,issuedAt:now,expiresAt:now+600000,routes:[route]};
const v2={...v1,version:2,reporter:{gatewayId,generation:1},routes:[{...route,revision:7}]};
const signed=(value:unknown)=>signManifest(value as GatewayManifest,keys.privateKey,now);
test('v1_has_no_reporting_authority',async()=>{
 const authority=new GatewayAuthority(keys.publicKey,cellId,{persist:async()=>{},apply:async()=>{},close:async()=>{}},()=>now);
 await authority.accept(signed(v1));
 assert.equal(typeof authority.forwardBinding,'function','applied authority must expose a reporting binding');
 assert.equal(authority.forwardBinding(route.installationId),undefined);
 assert.deepEqual(authority.routes,[route]);
});
test('failed_apply_or_expired_manifest_has_no_binding and returned binding is immutable',async()=>{
 let time=now,fail=false;
 const authority=new GatewayAuthority(keys.publicKey,cellId,{persist:async()=>{},apply:async()=>{if(fail)throw Error('apply failed');},close:async()=>{}},()=>time);
 await authority.accept(signed(v2));
 const binding=authority.forwardBinding(route.installationId)!;
 assert.deepEqual(binding,{cellId,gatewayId,generation:1,installationId:route.installationId,venueId:route.venueId,revision:7,
  routeId:'public_availability',routeBinding:routeBinding(route),manifestSequence:1,manifestExpiresAt:now+600000});
 assert.ok(Object.isFrozen(binding));assert.equal(authority.forwardBinding(randomUUID()),undefined);
 const rendered=renderHaproxy(authority.routes,{port:443,publicTlsPort:8444,gatePort:8080,certificateDirectory:'/input/public-certs'});
 assert.equal(rendered,renderHaproxy([route],{port:443,publicTlsPort:8444,gatePort:8080,certificateDirectory:'/input/public-certs'}));
 assert.equal(renderWireGuard(authority.routes),renderWireGuard([route]));
 // Exposing routes must not let a consumer rewrite applied report authority.
 authority.routes[0]!.port=444;assert.equal(authority.forwardBinding(route.installationId)!.routeBinding,binding.routeBinding);
 authority.routes[0]!.publicHostnames.push('other.example.test');assert.equal(authority.forwardBinding(route.installationId)!.routeBinding,binding.routeBinding);
 fail=true;await assert.rejects(authority.accept(signed({...v2,sequence:2})),/apply failed/);
 assert.equal(authority.forwardBinding(route.installationId),undefined);
 fail=false;await authority.accept(signed({...v2,sequence:2}));time+=600000;
 assert.equal(authority.forwardBinding(route.installationId),undefined);
 await authority.tick();assert.deepEqual(authority.routes,[]);
 const restarted=new GatewayAuthority(keys.publicKey,cellId,{persist:async()=>{},apply:async()=>{},close:async()=>{}},()=>time);
 await restarted.restore(signed(v2));assert.equal(restarted.sequence,1);assert.equal(restarted.forwardBinding(route.installationId),undefined);
});

test('restart with the hosted till disabled closes the cached pilot and retains the signed sequence',async()=>{
 const venueId='00000000-0000-4000-8000-000000000115';
 const pilot=signManifest({...v1,version:3,sequence:2,hostedStaff:{venueId,hostname:`staff-v-${venueId}.example.test`,address:'10.80.115.2',port:8443}},keys.privateKey,now);
 let closes=0;
 const authority=new GatewayAuthority(keys.publicKey,cellId,{persist:async()=>{},apply:async()=>{},close:async()=>{closes++;}},()=>now);
 await authority.restore(pilot);
 assert.equal(closes,1);assert.equal(authority.hasAuthority,false);assert.equal(authority.sequence,2);
 await assert.rejects(authority.accept(signed(v1)),/invalid_manifest/);
 await authority.accept(signed({...v1,sequence:3}));
 assert.deepEqual(authority.routes,[route]);
});

test('a withdrawn printed name can show a refusal only until its last signed expiry',async()=>{
 let time=now;
 const make=()=>new GatewayAuthority(keys.publicKey,cellId,{persist:async()=>{},apply:async()=>{},close:async()=>{}},()=>time);
 let during:string[]=[];
 const authority=new GatewayAuthority(keys.publicKey,cellId,{persist:async()=>{},apply:async routes=>{
  if(routes.length)during=authority.retryNames;
 },close:async()=>{}},()=>time),publicHostname='v-'+route.venueId+'.example.test';
 await authority.accept(signed({...v1,routes:[{...route,publicHostnames:[publicHostname]}]}));
 await authority.accept(signed({...v1,sequence:2,expiresAt:now+120000,routes:[{...route,publicHostnames:[publicHostname]}]}));
 const empty=signed({...v1,sequence:3,routes:[]});
 await authority.accept(empty);
 assert.deepEqual(authority.routes,[]);
 assert.deepEqual(authority.retryNames,[publicHostname]);
 const restarted=make();await restarted.restore(empty);
 assert.deepEqual(restarted.retryNames,[]);
 await authority.accept(signed({...v1,sequence:4,routes:[]}));
 time+=119999;assert.deepEqual(authority.retryNames,[publicHostname]);
 const replacement=signed({...v1,sequence:5,expiresAt:now+120000,routes:[{...route,installationId:randomUUID(),publicHostnames:[publicHostname]}]});
 during=[];await authority.accept(replacement);
 assert.deepEqual(during,[publicHostname]);
 assert.deepEqual(authority.retryNames,[]);
 await authority.accept(signed({...v1,sequence:6,routes:[]}));
 assert.deepEqual(authority.retryNames,[publicHostname]);
 time++;assert.deepEqual(authority.retryNames,[]);
});

test('only the printed name gets a retry page when a custom domain route is withdrawn',async()=>{
 const authority=new GatewayAuthority(keys.publicKey,cellId,{persist:async()=>{},apply:async()=>{},close:async()=>{}},()=>now);
 const printedHostname='v-'+route.venueId+'.example.test',both={...route,publicHostnames:[...route.publicHostnames,printedHostname]};
 await authority.accept(signed({...v1,routes:[both]}));
 await authority.accept(signed({...v1,sequence:2,routes:[]}));
 assert.deepEqual(authority.retryNames,[printedHostname]);
 await authority.accept(signed({...v1,sequence:3,routes:[both]}));
 assert.deepEqual(authority.retryNames,[]);
});

test('a chosen name gets a retry only while the whole venue is withdrawn and its signature is current',async()=>{
 let time=now;
 const authority=new GatewayAuthority(keys.publicKey,cellId,{persist:async()=>{},apply:async()=>{},close:async()=>{}},()=>time);
 const printed='v-'+route.venueId+'.example.test',chosenHostname='north.example.test';
 const all={...route,chosenHostname,publicHostnames:[...route.publicHostnames,chosenHostname,printed]};
 const remaining={...route,publicHostnames:[...route.publicHostnames,printed]};
 await authority.accept(signed({...v1,routes:[all]}));
 await authority.accept(signed({...v1,sequence:2,routes:[remaining]}));
 assert.deepEqual(authority.retryNames,[]);
 await authority.accept(signed({...v1,sequence:3,routes:[all]}));
 await authority.accept(signed({...v1,sequence:4,routes:[]}));
 assert.deepEqual(authority.retryNames,[chosenHostname,printed]);
 await authority.accept(signed({...v1,sequence:5,routes:[remaining]}));
 assert.deepEqual(authority.retryNames,[]);
 await authority.accept(signed({...v1,sequence:6,routes:[all]}));
 await authority.accept(signed({...v1,sequence:7,routes:[]}));
 assert.deepEqual(authority.retryNames,[chosenHostname,printed]);
 time=v1.expiresAt;
 assert.deepEqual(authority.retryNames,[]);
 assert.throws(()=>signed({...v1,routes:[{...remaining,chosenHostname}]}),/invalid_manifest/);
});

test('a failed update before withdrawal keeps the last working retry names',async()=>{
 let fail=false;
 const authority=new GatewayAuthority(keys.publicKey,cellId,{persist:async()=>{},apply:async()=>{if(fail)throw Error('failed');},close:async()=>{}},()=>now);
 const chosenHostname='sol.example.test',printed='v-'+route.venueId+'.example.test';
 const routes=[{...route,chosenHostname,publicHostnames:[chosenHostname,printed]}];
 await authority.accept(signed({...v1,routes}));
 fail=true;
 await assert.rejects(authority.accept(signed({...v1,sequence:2,routes})),/failed/);
 fail=false;
 await authority.accept(signed({...v1,sequence:3,routes:[]}));
 assert.deepEqual(authority.retryNames,[chosenHostname,printed]);
});
