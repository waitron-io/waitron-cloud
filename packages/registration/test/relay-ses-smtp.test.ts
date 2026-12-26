import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import type {SMTPServerOptions} from 'smtp-server';
import {config} from './fixtures/mail-attempt.ts';
import {invoice,invoiceLogo,dailyReportTotals} from './fixtures/paid-relay.ts';
import {createSesRelaySender} from '../src/relay-ses-smtp.ts';
import type {RelayContent} from '../src/relay-smtp.ts';
import {tlsSmtp,smtpConfig} from './fixtures/ses-smtp.ts';
import {feedbackFixture} from './fixtures/ses-feedback.ts';
import {validateSesFeedbackConfig} from '../src/ses-feedback-config.ts';

const content=()=>({version:1,grantId:randomUUID(),grantRevision:1,messageId:randomUUID(),class:'password_reset',recipient:'guest@example.test',locale:'en',timeZone:'Europe/Madrid',displayName:'La Plaza',token:'T'.repeat(42)+'A',expiresAt:new Date(Date.now()+60000).toISOString(),managementOrigin:'https://venue.example.test'} satisfies RelayContent);
const admission={attemptTag:'A'.repeat(43),configurationSet:'transactional'};
test('standalone relay authenticates verified TLS, preserves RFC ID and extracts only separate acceptance metadata',async()=>{
 const create=createSesRelaySender,smtp=await tlsSmtp();
 try{
  const send=create(config(),{...smtpConfig,port:smtp.port},{ca:smtp.cert}),body=content();
  assert.deepEqual(await send(body,admission,new AbortController().signal,{from:'office@venue.example.test',replyTo:'office@venue.example.test'}),{outcome:'accepted',providerReceipt:{provider:'ses',messageId:'ses-message-1'}});
  assert.equal(smtp.captured.length,1);
  const sent=smtp.captured[0]!;assert.equal(sent.secure,true);assert.deepEqual(sent.to,[body.recipient]);assert.equal(sent.from,smtpConfig.from);
  assert.ok(sent.raw.includes(`From: Waitron Cloud <${smtpConfig.from}>`));
  assert.ok(sent.raw.includes(`Message-ID: <${body.messageId}@mail.example.test>`));
  assert.match(sent.raw,/X-SES-CONFIGURATION-SET: transactional/i);
  assert.match(sent.raw.replace(/\r\n[ \t]+/g,' '),new RegExp(`X-SES-MESSAGE-TAGS: waitron-attempt=${admission.attemptTag}`,'i'));
  assert.ok(sent.raw.includes('Reset your Waitron password'));
  for(const invalid of [{...admission,configurationSet:'caller-selected'},{...admission,attemptTag:body.recipient}]){
   await assert.rejects(send(body,invalid,new AbortController().signal),/delivery_configuration/);
  }
  assert.equal(smtp.connections,1);
 }finally{await smtp.close();}
});

test('an admitted venue identity cannot send from another domain',async()=>{
 const {policy,input}=feedbackFixture('eu-north-1',['venue-email']);
 const senderIdentityArn='arn:aws:ses:eu-north-1:123456789012:identity/cafe.example.test';
 const smtpBindings=policy.smtpBindings.map(binding=>({...binding,venueIdentityArn:senderIdentityArn}));
 const settings=validateSesFeedbackConfig({...policy,smtpBindings},{...input,venueIdentityArn:senderIdentityArn});
 const smtp=await tlsSmtp();try{
  const send=createSesRelaySender(settings,{...smtpConfig,port:smtp.port},{ca:smtp.cert});
  await assert.rejects(send(content(),{...admission,senderIdentityArn},new AbortController().signal,
   {from:'office@sub.cafe.example.test',replyTo:'office@cafe.example.test'}),/delivery_configuration/);
  const otherIdentity='arn:aws:ses:eu-north-1:123456789012:identity/bar.example.test';
  await assert.rejects(send(content(),{...admission,senderIdentityArn:otherIdentity},new AbortController().signal,
   {from:'office@bar.example.test',replyTo:'office@bar.example.test'}),/delivery_configuration/);
  assert.equal(smtp.connections,0);
  const accepted=await send(content(),{...admission,senderIdentityArn},new AbortController().signal,
   {from:'office@cafe.example.test',replyTo:'office@cafe.example.test'});
  assert.equal(accepted.outcome,'accepted');assert.equal(smtp.connections,1);
 }finally{await smtp.close();}
});

test('an unpinned relay sends only from the admitted domain in its SES scope',async t=>{
 const smtp=await tlsSmtp();t.after(()=>smtp.close());
 const send=createSesRelaySender(config(),{...smtpConfig,port:smtp.port},{ca:smtp.cert});
 const senderIdentityArn='arn:aws:ses:eu-north-1:123456789012:identity/cafe.example.test';
 const sender={from:'office@cafe.example.test',replyTo:'reply@cafe.example.test'};
 const signal=new AbortController().signal;
 for(const invalid of [senderIdentityArn.replace('123456789012','999999999999'),senderIdentityArn.replace('eu-north-1','eu-west-3'),
  senderIdentityArn.replace('cafe.example.test','bar.example.test')]){
  await assert.rejects(send(content(),{...admission,senderIdentityArn:invalid},signal,sender),/delivery_configuration/);
 }
 assert.equal(smtp.connections,0);
 assert.equal((await send(content(),{...admission,senderIdentityArn},signal,sender)).outcome,'accepted');
 assert.deepEqual(smtp.captured.map(mail=>mail.from),[sender.from]);
});

test('relay preserves acceptance when provider ID is absent, malformed or oversized',async()=>{
 const create=createSesRelaySender;
 for(const reply of ['Ok','Ok bad id','Ok '+'x'.repeat(257)]){
  let count=0;const smtp=await tlsSmtp({onData(stream,_session,done){stream.resume();stream.on('end',()=>{count++;done(null,reply);});}});
  try{assert.deepEqual(await create(config(),{...smtpConfig,port:smtp.port},{ca:smtp.cert})(content(),admission,new AbortController().signal),{outcome:'accepted'});assert.equal(count,1);}
  finally{await smtp.close();}
 }
});

test('relay separates temporary and permanent refusal without leaking SMTP diagnostics',async()=>{
 const create=createSesRelaySender;
 for(const [command,responseCode,diagnostic,outcome] of [
  ['onRcptTo',451,'4.1.1 private SMTP diagnostic','temporary'],
  ['onRcptTo',550,'5.7.1 private SMTP policy diagnostic','refused'],
  ['onRcptTo',550,'5.1.1 private recipient diagnostic','recipient_refused'],
  ['onRcptTo',550,'5.1.7 private sender diagnostic','refused'],
  ['onRcptTo',550,'private SMTP diagnostic','refused'],
  ['onRcptTo',553,'private address unknown diagnostic','recipient_refused'],
  ['onMailFrom',553,'private sender diagnostic','refused'],
 ] as const){
  const refuse:NonNullable<SMTPServerOptions['onRcptTo']>=(_address,_session,done)=>done(Object.assign(new Error(diagnostic),{responseCode}));
  const smtp=await tlsSmtp({[command]:refuse});
  try{assert.deepEqual(await create(config(),{...smtpConfig,port:smtp.port},{ca:smtp.cert})(content(),admission,new AbortController().signal),{outcome});assert.equal(smtp.captured.length,0);}
  finally{await smtp.close();}
 }
});

test('relay retains retryable configuration faults before DATA',async()=>{
 const create=createSesRelaySender,smtp=await tlsSmtp(),untrusted=await tlsSmtp();
 try{
  assert.deepEqual(await create(config(),{...smtpConfig,port:smtp.port},{ca:untrusted.cert})(content(),admission,new AbortController().signal),{outcome:'temporary'});
  assert.deepEqual(await create(config(),{...smtpConfig,port:smtp.port,password:'wrong'},{ca:smtp.cert})(content(),admission,new AbortController().signal),{outcome:'temporary'});
  assert.equal(smtp.captured.length,0);
 }finally{await smtp.close();await untrusted.close();}
});

test('relay retries a trusted TLS server that omits authentication without DATA',async()=>{
 const smtp=await tlsSmtp({disabledCommands:['AUTH'],authOptional:true});try{
  assert.deepEqual(await createSesRelaySender(config(),{...smtpConfig,port:smtp.port},{ca:smtp.cert})(content(),admission,new AbortController().signal),{outcome:'temporary'});
  assert.equal(smtp.captured.length,0);
 }finally{await smtp.close();}
});

test('relay deadlines and cancellation destroy the owned stalled socket',async()=>{
 const create=createSesRelaySender;
 for(const external of [false,true]){
  let connected!:()=>void;const ready=new Promise<void>(r=>connected=r);
  const smtp=await tlsSmtp({onConnect(){connected();}}),controller=new AbortController();
  try{
   const pending=create(config(),{...smtpConfig,port:smtp.port,timeoutMs:external?5000:100},{ca:smtp.cert})(content(),admission,controller.signal);
   if(external){await Promise.race([ready,pending.then(()=>assert.fail('send ended before the cancellation fixture connected'))]);controller.abort();}
   assert.deepEqual(await pending,{outcome:'uncertain'});
   for(let i=0;i<100&&smtp.activeConnections;i++)await delay(5);
   assert.equal(smtp.activeConnections,0);
  }finally{await smtp.close();}
 }
});

test('relay loses acknowledgement after DATA conservatively without a resend',async()=>{
 const create=createSesRelaySender;let count=0;
 const smtp=await tlsSmtp({onData(stream){stream.resume();stream.on('end',()=>{count++;smtp.destroyConnections();});}});
 try{
  assert.deepEqual(await create(config(),{...smtpConfig,port:smtp.port},{ca:smtp.cert})(content(),admission,new AbortController().signal),{outcome:'uncertain'});
  assert.equal(count,1);assert.equal(smtp.connections,1);
 }finally{await smtp.close();}
});

test('the TLS relay delivers version 2 as plain text and HTML',async()=>{
 const smtp=await tlsSmtp();
 try{
  const {token: _token,...common}=content();
  const body:RelayContent={...common,version:2,class:'role_membership_changed',
   facts:{change:'added',editorName:'Ana',roleName:'Night service',at:new Date().toISOString()}};
  const send=createSesRelaySender(config(),{...smtpConfig,port:smtp.port},{ca:smtp.cert});
  assert.equal((await send(body,admission,new AbortController().signal)).outcome,'accepted');
  assert.equal(smtp.captured.length,1);
  const {raw}=smtp.captured[0]!;
  assert.match(raw,/Content-Type: text\/plain/i);
  assert.match(raw,/Content-Type: text\/html/i);
  assert.match(raw,/Ana added you to Night service/);
 }finally{await smtp.close();}
});

test('the TLS relay carries a venue name and reply address with the configured sender', async t=>{
 const smtp=await tlsSmtp();t.after(()=>smtp.close());
 const send=createSesRelaySender(config(),{...smtpConfig,port:smtp.port},{ca:smtp.cert});
 const sent=await send(content(),admission,new AbortController().signal,{name:'Cafe Sol',replyTo:'office@example.test'});
 assert.equal(sent.outcome,'accepted');
 assert.equal(smtp.captured[0]!.from,smtpConfig.from);
 assert.ok(smtp.captured[0]!.raw.includes(`From: Cafe Sol <${smtpConfig.from}>`));
 assert.match(smtp.captured[0]!.raw,/^Reply-To: office@example\.test\r?$/m);
});

test('SES keeps invoice and receipt PDFs and the daily report link',async t=>{
 const smtp=await tlsSmtp();t.after(()=>smtp.close());
 const send=createSesRelaySender(config(),{...smtpConfig,port:smtp.port},{ca:smtp.cert});
 const managementOrigin='https://manage.example.test';
 const common=()=>({messageId:randomUUID(),grantId:randomUUID(),grantRevision:1,recipient:'guest@example.test',
  displayName:'Cafe Norte',timeZone:'Europe/Madrid',locale:'en-GB',token:'',expiresAt:new Date(Date.now()+60000).toISOString()});
 async function receive(message:RelayContent){
  const index=smtp.captured.length;
  assert.equal((await send(message,admission,new AbortController().signal)).outcome,'accepted');
  assert.equal(smtp.captured.length,index+1);
  return smtp.captured[index]!.raw;
 }
 const pdf=Buffer.from(Array.from({length:2048},(_,i)=>i%256));
 pdf.write('%PDF-1.7\n');
 const orderUrl='https://cafe.example.test/_order/o/abcdefghijklmnop';
 for(const invoiceType of ['F1','R1','F2'] as const){
  const {body,detached}=invoice(common(),pdf);
  const facts={...body.facts,invoiceType,...(invoiceType==='F2'?{orderUrl}:{})};
  const {proof,logo}=invoiceLogo();
  const raw=await receive({...body,facts,managementOrigin,...(invoiceType==='F1'
   ?{logo:proof,detached:{...detached,logo}}:{detached})});
  if(invoiceType==='F1'){
   assert.match(raw,/^Content-ID: <logo@waitron>\r?$/im);
   assert.match(raw,/^Content-Disposition: inline/im);
  }
  const attachments=raw.split(/\r?\n--[^\r\n]+\r?\n/).filter(part=>/^Content-Disposition: attachment/im.test(part));
  assert.equal(attachments.length,1,invoiceType);
  const [headers,data]=attachments[0]!.split(/\r?\n\r?\n/);
  assert.match(headers!,/^Content-Type: application\/pdf;/im);
  assert.match(headers!,/filename="?A-1\.pdf"?(?:\r?$)/im);
  assert.deepEqual(Buffer.from(data!,'base64'),pdf);
  if(invoiceType==='F2')assert.ok(raw.replace(/=\r?\n/g,'').includes(orderUrl));
 }
 const report=(await receive({...dailyReportTotals(common()),managementOrigin})).replace(/=\r?\n/g,'');
 assert.doesNotMatch(report,/Content-Disposition: attachment/i);
 assert.ok(report.includes('Payments received  =E2=82=AC10.00'));
 assert.ok(report.includes('Total including VAT\r\n=E2=82=AC12.10'));
 assert.ok(report.includes('https://manage.example.test/sales/daily-report/2026-11-29'));
});
