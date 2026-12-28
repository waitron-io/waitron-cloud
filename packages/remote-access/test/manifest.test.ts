import assert from 'node:assert/strict';
import {generateKeyPairSync,randomUUID,randomBytes} from 'node:crypto';
import {test} from 'node:test';
import {signManifest,verifyManifest,type GatewayManifest} from '../src/manifest.ts';
const keys=generateKeyPairSync('ed25519'),foreign=generateKeyPairSync('ed25519');
const now=Date.now(),cellId=randomUUID();
const value:GatewayManifest={version:1,audience:'waitron-cloud-gateway',cellId,sequence:1,issuedAt:now,expiresAt:now+600000,routes:[{installationId:randomUUID(),venueId:randomUUID(),staffHostname:'staff.sol.example.test',publicHostnames:['sol.example.test'],address:'10.77.0.2',port:443,peerPublicKey:randomBytes(32).toString('base64')}]};
test('signed gateway authority binds exact cell, purpose, contents, sequence and expiry',()=>{
 const envelope=signManifest(value,keys.privateKey);
 assert.deepEqual(verifyManifest(envelope,keys.publicKey,cellId,now,0),value);
 for(const [key,cell,time,sequence] of [[foreign.publicKey,cellId,now,0],[keys.publicKey,randomUUID(),now,0],[keys.publicKey,cellId,value.expiresAt,0],[keys.publicKey,cellId,now,1]] as const)
  assert.throws(()=>verifyManifest(envelope,key,cell,time,sequence),/invalid_manifest/);
 const changed={...envelope,payload:Buffer.from(JSON.stringify({...value,expiresAt:now+700000})).toString('base64url')};
 assert.throws(()=>verifyManifest(changed,keys.publicKey,cellId,now,0),/invalid_manifest/);
 for(const patch of [{audience:'control'},{expiresAt:now+600001},{issuedAt:now+61000,expiresAt:now+120000},{extra:true},{routes:[value.routes[0],value.routes[0]]}])
  assert.throws(()=>signManifest({...value,...patch} as GatewayManifest,keys.privateKey),/invalid_manifest/);
});
test('routes reject command injection, public/private name overlap and invalid WireGuard keys',()=>{
 for(const patch of [{publicHostnames:[]},{staffHostname:'staff.example.test\nbackend steal'},{publicHostnames:[value.routes[0]!.staffHostname]},{address:'127.0.0.1'},{port:0},{peerPublicKey:'a'.repeat(44)}])
  assert.throws(()=>signManifest({...value,routes:[{...value.routes[0]!,...patch}]},keys.privateKey),/invalid_manifest/);
});

test('v2_requires_revision_and_reporter while preserving strict v1 shape',()=>{
 const v2={...value,version:2,reporter:{gatewayId:randomUUID(),generation:1},routes:[{...value.routes[0]!,revision:0}]};
 const envelope=signManifest(v2 as unknown as GatewayManifest,keys.privateKey,now);
 assert.deepEqual(verifyManifest(envelope,keys.publicKey,cellId,now),v2);
 const bad=[{...v2,reporter:undefined},{...v2,reporter:{...v2.reporter,generation:0}},
  {...v2,reporter:{...v2.reporter,extra:true}},{...v2,reporter:{...v2.reporter,gatewayId:'invalid'}},
  ...[undefined,-1,0.1,Number.MAX_SAFE_INTEGER+1].map(revision=>({...v2,routes:[{...v2.routes[0]!,revision}]})),
  {...v2,routes:[{...v2.routes[0]!,extra:true}]},{...value,reporter:v2.reporter},{...value,routes:v2.routes}];
 for(const input of bad)assert.throws(()=>signManifest(input as unknown as GatewayManifest,keys.privateKey,now),/invalid_manifest/);
 for(const [time,sequence] of [[value.expiresAt,0],[now,1]])assert.throws(()=>verifyManifest(envelope,keys.publicKey,cellId,time,sequence),/invalid_manifest/);
});

test('v3 signs a distinct hosted staff destination and refuses duplicate names or venue IDs',()=>{
 const venueId='00000000-0000-4000-8000-000000000115';
 const hostedStaff={venueId,hostname:`staff-v-${venueId}.example.test`,address:'10.80.115.2',port:8443 as const};
 const v3={...value,version:3 as const,hostedStaff};
 const envelope=signManifest(v3,keys.privateKey,now);
 assert.deepEqual(verifyManifest(envelope,keys.publicKey,cellId,now),v3);
 for(const entry of [{...hostedStaff,hostname:'staff.other.example.test'},{...hostedStaff,port:443},{...hostedStaff,address:'10.79.0.3'},
  {...hostedStaff,extra:true},undefined,[hostedStaff,hostedStaff]])
  assert.throws(()=>signManifest({...v3,hostedStaff:entry} as unknown as typeof v3,keys.privateKey,now),/invalid_manifest/);
 for(const route of [{...value.routes[0]!,venueId},{...value.routes[0]!,staffHostname:hostedStaff.hostname},{...value.routes[0]!,publicHostnames:[hostedStaff.hostname]}])
  assert.throws(()=>signManifest({...v3,routes:[route]},keys.privateKey,now),/invalid_manifest/);
});

test('one signed route can keep its printed name without sharing it with another venue',()=>{
 const first=value.routes[0]!,printedHostname='v-'+first.venueId+'.example.test';
 const second={...first,installationId:randomUUID(),venueId:randomUUID(),staffHostname:'staff.two.example.test',
  publicHostnames:['two.example.test'],address:'10.77.0.3',peerPublicKey:randomBytes(32).toString('base64')};
 const both={...first,publicHostnames:[...first.publicHostnames,'chosen.example.test',printedHostname]};
 const manifest={...value,routes:[both,second]};
 assert.deepEqual(verifyManifest(signManifest(manifest,keys.privateKey,now),keys.publicKey,cellId,now),manifest);
 for(const collision of [{...second,publicHostnames:[printedHostname]},{...second,staffHostname:printedHostname}]){
  for(const routes of [[both,collision],[collision,both]])
   assert.throws(()=>signManifest({...value,routes},keys.privateKey,now),/invalid_manifest/);
 }
 for(const name of [first.publicHostnames[0]!,first.staffHostname,'invalid name',''])
  assert.throws(()=>signManifest({...value,routes:[{...both,publicHostnames:[...first.publicHostnames,name]}]},keys.privateKey,now),/invalid_manifest/);
});
