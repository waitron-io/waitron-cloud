import assert from 'node:assert/strict';
import test from 'node:test';
import {relayFixture} from './fixtures/relay.ts';

test('a box hears that email is on wherever a relay is set up, with no price plan and nothing agreed',async t=>{
 const f=await relayFixture();t.after(()=>f.close());
 const box=await f.venue();
 const ask=async(body:object)=>{
  const {status,body:reply}=await f.request('/api/installations/configuration',box.proof('configuration',{servicesVersion:2,...body}));
  return {status,emailRelay:reply.emailRelay,approval:reply.staffEmailApproval};
 };
 const grant={id:box.installationId,revision:1,expiresAt:'9999-12-31T23:59:59.999Z',enabled:true,
  paid:true,collectionMail:true,dailyReportStuckOrders:true,invoiceBranding:true,remoteLinks:true};
 assert.deepEqual(await ask({managementOrigin:'https://waitron.local'}),{status:200,emailRelay:{version:1,grant},approval:undefined});
 assert.deepEqual(await ask({paidMailFailures:true}),{status:200,emailRelay:{version:1,grant,paidFailures:{entries:[],olderCount:0}},approval:undefined});
 const portal=await f.request('/api/account/staff-email/preview',{},{origin:f.origin});
 assert.deepEqual([portal.status,portal.body],[404,{error:'not_found'}]);
 await f.restart(null);
 assert.deepEqual(await ask({}),{status:200,emailRelay:{version:1,grant:null},approval:undefined});
});
