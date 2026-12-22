import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {after,afterEach,before,test} from 'node:test';
import {EmailWorker,createLocalAccountMailer,createSmtpAccountMailer,transaction} from '../src/index.ts';
import {EmailDeliveryError,type EmailDeliveryFailure} from '../src/email-delivery.ts';
import {database} from '../../account-http/test/fixtures.ts';
import {captured} from './fixtures/captured-mail.ts';
import {config as sesConfig,keys as recipientKeys} from './fixtures/mail-attempt.ts';
import {smtpConfig,tlsSmtp} from './fixtures/ses-smtp.ts';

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

test('a lost message alerts the operator once, a lost receipt alerts nobody, and the text is erased',async()=>{
 await queueMessage();await queueReceipt();
 await drain(failing('delivery_rejected'));
 assert.deepEqual([...await rows('contact_message'),...await rows('report_receipt')].map(row=>[row.status,row.payload]),[['failed',null],['failed',null]]);
 assert.equal((await rows('operator_notice')).length,1);
});

test('the alert reaches the operator and repeats nothing typed',async()=>{
 await queueMessage();
 await db.pool.query('UPDATE email_outbox SET expires_at=clock_timestamp()');
 await drain(new EmailWorker(db.pool,db.outbox,mailpit()));
 const mail=await captured(inbox,'Waitron Cloud: report not delivered',operatorEmail);
 assert.equal(mail.Text.includes(typed),false);
});

test('without a usable operator account a lost message alerts nobody',async()=>{
 for(const account of [null,randomUUID()])await queueMessage(report,account);
 await drain(failing('delivery_rejected'));
 assert.equal((await rows('contact_message')).length,2);assert.equal((await rows('operator_notice')).length,0);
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
