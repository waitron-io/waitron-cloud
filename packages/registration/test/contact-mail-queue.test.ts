import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {after,afterEach,before,test} from 'node:test';
import {EmailWorker,HistoryCleanup,createLocalAccountMailer,createSmtpAccountMailer,parseHistoryCleanupPolicy,transaction} from '../src/index.ts';
import {EmailDeliveryError,type EmailDeliveryFailure} from '../src/email-delivery.ts';
import {database} from '../../account-http/test/fixtures.ts';
import {captured} from './fixtures/captured-mail.ts';
import {config as sesConfig,fixture as mailFixture,keys as recipientKeys} from './fixtures/mail-attempt.ts';
import {smtpConfig,tlsSmtp} from './fixtures/ses-smtp.ts';
import {feedbackEnvelope,feedbackEvent} from './fixtures/ses-feedback.ts';
import {applySesFeedback} from '../src/ses-feedback-store.ts';
import {parseSesFeedback} from '../src/ses-feedback-event.ts';

const sentAt='2026-12-22T11:04:00.000Z',typed='private-typed-sentinel',inbox=process.env.MAILPIT_TEST_URL!;
const report={email:'contact@example.test',form:'report',address:`https://${typed}.example.test/`,text:typed,childAbuse:false,name:typed,from:'guest@example.test',sentAt} as const;
let db:Awaited<ReturnType<typeof database>>,operator:string,operatorEmail:string;
before(async()=>{
 db=await database();operator=randomUUID();operatorEmail=`operator-${operator}@example.test`;
 await db.pool.query('INSERT INTO cloud_accounts(id) VALUES($1)',[operator]);
 await db.pool.query("INSERT INTO cloud_credentials(account_id,email,password_hash,email_verified_at) VALUES($1,$2,'synthetic',clock_timestamp())",[operator,operatorEmail]);
});
afterEach(async()=>{await db.pool.query('DELETE FROM email_outbox');});
after(async()=>db?.close());

const queueMessage=(message:Parameters<typeof db.outbox.enqueueContactMessage>[1]=report,account:string|null=operator)=>transaction(db.pool,client=>db.outbox.enqueueContactMessage(client,message,account??undefined));
const queueReceipt=(email='guest@example.test')=>transaction(db.pool,client=>db.outbox.enqueue(client,'report_receipt',{email,sentAt}));
const rows=async(kind:string)=>(await db.pool.query('SELECT * FROM email_outbox WHERE kind=$1',[kind])).rows;
const drain=async(worker:EmailWorker)=>{while(await worker.runOnce()){}};
const failing=(code:EmailDeliveryFailure)=>{
 const send=async()=>{throw new EmailDeliveryError(code);};
 return new EmailWorker(db.pool,db.outbox,{sendVerification:send,sendPasswordReset:send,sendPasswordChanged:send,sendServiceAlert:send,sendOperatorNotice:send,sendContactMessage:send,sendReportReceipt:send});
};
const mailpit=()=>createLocalAccountMailer({port:Number(process.env.MAILPIT_TEST_SMTP_PORT)});

for(const [kind,queue] of [['contact_message',()=>queueMessage()],['report_receipt',()=>queueReceipt()]] as const)
 test(`a ${kind} is tried for seven days, quickly and then every four hours`,async()=>{
  await queue();
  const {rows:[{days}]}=await db.pool.query('SELECT extract(epoch FROM expires_at-created_at)/86400 AS days FROM email_outbox');
  assert.equal(Math.round(Number(days)*1000)/1000,7);
  const waits:number[]=[];
  for(let i=0;i<45;i++){
   await db.pool.query('UPDATE email_outbox SET available_at=clock_timestamp()');
   await failing('delivery_failed').runOnce();
   const {rows:[row]}=await db.pool.query('SELECT status,round(extract(epoch FROM available_at-clock_timestamp()))::integer AS wait FROM email_outbox');
   assert.equal(row.status,'pending');waits.push(row.wait);
  }
  assert.deepEqual(waits.slice(0,11),[30,60,120,240,480,960,1920,3840,7680,14400,14400]);
 });

test('a refused message to us waits and is lost only at expiry, which alerts the operator once; a refused receipt is lost at once',async()=>{
 await queueMessage();await queueReceipt();
 await drain(failing('delivery_rejected'));
 const [message]=await rows('contact_message'),[receipt]=await rows('report_receipt');
 assert.deepEqual([message.status,message.last_error,message.payload===null],['pending','delivery_rejected',false]);
 assert.deepEqual([receipt.status,receipt.payload],['failed',null]);
 assert.equal((await rows('operator_notice')).length,0);
 await db.pool.query("UPDATE email_outbox SET expires_at=clock_timestamp() WHERE kind='contact_message'");
 await drain(failing('delivery_rejected'));
 assert.deepEqual((await rows('contact_message')).map(row=>[row.status,row.payload]),[['expired',null]]);
 assert.equal((await rows('operator_notice')).length,1);
});

test('the alert reaches the operator and repeats nothing typed',async()=>{
 await queueMessage();
 await db.pool.query('UPDATE email_outbox SET expires_at=clock_timestamp()');
 await drain(new EmailWorker(db.pool,db.outbox,mailpit()));
 const mail=await captured(inbox,'Waitron Cloud: report not delivered',operatorEmail);
 assert.equal(mail.Text.includes(typed),false);
});

test('history cleanup removes a finished message with its form, and keeps a pending one',async()=>{
 await queueMessage();await db.pool.query("UPDATE email_outbox SET status='sent',key_id=NULL,payload=NULL,finished_at=clock_timestamp()");
 await queueMessage({...report,form:'contact',name:null,address:null});
 await db.pool.query("UPDATE email_outbox SET created_at='2020-01-01',expires_at='2020-01-08',finished_at=CASE status WHEN 'sent' THEN '2020-01-02'::timestamptz END");
 await new HistoryCleanup(db.pool).run(parseHistoryCleanupPolicy({cutoffs:{emailDeliveries:'2025-01-01T00:00:00.000Z'}}),{apply:true});
 assert.deepEqual((await rows('contact_message')).map(row=>row.status),['pending']);
 assert.deepEqual((await db.pool.query('SELECT form FROM contact_messages')).rows,[{form:'contact'}]);
});

test('without a usable operator account a lost message alerts nobody',async()=>{
 const disabled=randomUUID(),unverified=randomUUID();
 await db.pool.query('INSERT INTO cloud_accounts(id,disabled_at) VALUES($1,clock_timestamp()),($2,NULL)',[disabled,unverified]);
 await db.pool.query("INSERT INTO cloud_credentials(account_id,email,password_hash,email_verified_at) VALUES($1,$2,'synthetic',clock_timestamp()),($3,$4,'synthetic',NULL)",
  [disabled,`disabled-${disabled}@example.test`,unverified,`unverified-${unverified}@example.test`]);
 for(const account of [null,randomUUID(),disabled,unverified])await queueMessage(report,account);
 await db.pool.query('UPDATE email_outbox SET expires_at=clock_timestamp()');
 await drain(failing('delivery_rejected'));
 assert.deepEqual((await rows('contact_message')).map(row=>row.status),Array(4).fill('expired'));assert.equal((await rows('operator_notice')).length,0);
});

test('both reach Mailpit, and only the message to us answers to the guest',async()=>{
 const email=`${randomUUID()}@example.test`;
 await queueMessage({...report,email});await queueReceipt(email);
 assert.equal((await rows('contact_message'))[0].payload.includes(typed),false,'the stored text is encrypted');
 await drain(new EmailWorker(db.pool,db.outbox,mailpit()));
 const replies=async(subject:string)=>((await captured(inbox,subject,email)) as unknown as {ReplyTo:{Address:string}[]}).ReplyTo.map(to=>to.Address);
 assert.deepEqual(await replies('Report of illegal content'),[report.from]);
 assert.deepEqual(await replies('We received your report'),[]);
});

test('the real provider path sends both, even after many tries, with the reply address in the header',async()=>{
 await queueMessage();await queueMessage({...report,form:'report',childAbuse:true,name:null,from:null});await queueReceipt();
 await db.pool.query('UPDATE email_outbox SET attempts=40,failures=40');
 const config=sesConfig(),smtp=await tlsSmtp({distinctProviderIds:true});
 try{
  await drain(new EmailWorker(db.pool,db.outbox,createSmtpAccountMailer({...smtpConfig,port:smtp.port},{ca:smtp.cert},config),{ses:{config,recipientKeys}}));
  assert.deepEqual(smtp.captured.map(mail=>[mail.to[0],/^Subject: (.*?)\r?$/m.exec(mail.raw)![1],/^Reply-To: (.*?)\r?$/m.exec(mail.raw)?.[1]]),[
   ['contact@example.test','Report of illegal content','guest@example.test'],['contact@example.test','Report of illegal content',undefined],
   ['guest@example.test','We received your report',undefined]]);
  assert.match(smtp.captured[0]!.raw,/^From: "?Waitron Cloud"? </m);
 }finally{await smtp.close();}
});

test('on the real provider path a message to us survives a refusal and a suppressed address, and arrives once both are corrected',async()=>{
 const {pool,close}=await mailFixture(),config=sesConfig();let refuse=true;
 await transaction(pool,client=>db.outbox.enqueueContactMessage(client,report));
 const smtp=await tlsSmtp({onRcptTo:(_address,_session,done)=>done(refuse?Object.assign(new Error('refused'),{responseCode:554}):null)});
 try{
  const worker=new EmailWorker(pool,db.outbox,createSmtpAccountMailer({...smtpConfig,port:smtp.port},{ca:smtp.cert},config),{ses:{config,recipientKeys}});
  const attempt=async()=>{
   await pool.query('UPDATE email_outbox SET available_at=clock_timestamp()');await worker.runOnce();
   const {rows:[row]}=await pool.query('SELECT * FROM email_outbox');
   const {rows:attempts}=await pool.query('SELECT attempt,attempt_tag FROM mail_attempts WHERE queue_id=$1 ORDER BY attempt',[row.id]);
   return {tag:attempts[0].attempt_tag,seen:[row.status,row.last_error,attempts.map(found=>found.attempt)]};
  };
  const first=await attempt();assert.deepEqual(first.seen,['pending','delivery_rejected',[1]]);
  const bounce=feedbackEvent();bounce.mail.tags['waitron-attempt']=[first.tag];bounce.mail.messageId='ses-bounce-1';bounce.mail.destination=[report.email];bounce.bounce.bouncedRecipients=[{emailAddress:report.email}];
  assert.equal(await applySesFeedback(pool,config,recipientKeys,parseSesFeedback(JSON.stringify(feedbackEnvelope(bounce)),config)),'applied');
  refuse=false;
  assert.deepEqual((await attempt()).seen,['pending','delivery_rejected',[1]]);assert.equal(smtp.captured.length,0);
  await pool.query('DELETE FROM mail_suppressions');
  assert.deepEqual((await attempt()).seen,['sent','delivery_rejected',[1,3]]);assert.equal(smtp.captured.length,1);
 }finally{await smtp.close();await close();}
});
