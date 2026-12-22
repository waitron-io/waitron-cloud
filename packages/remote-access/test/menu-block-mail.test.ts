import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {after,afterEach,before,test} from 'node:test';
import {EmailWorker,HistoryCleanup,createLocalAccountMailer,createSmtpAccountMailer,parseHistoryCleanupPolicy,transaction} from '@waitron-cloud/registration';
import {guestMenuFixture,registerGuestMenuInstallation} from './fixtures/guest-menu.ts';
import {captured} from '../../registration/test/fixtures/captured-mail.ts';
import {config as sesConfig,keys as recipientKeys} from '../../registration/test/fixtures/mail-attempt.ts';
import {smtpConfig,tlsSmtp} from '../../registration/test/fixtures/ses-smtp.ts';
import {EmailDeliveryError,type EmailDeliveryFailure} from '../../registration/src/email-delivery.ts';
import {blockMenuAndEmailOwner,liftMenuBlock,menuBlockOwnerEmails} from '../src/menu-block.ts';

const law={ground:'law',rule:'the Synthetic Property Act, article 17',facts:'A synthetic photo is used without permission.',
 explanation:'Only its author can allow its use.',reportLed:true,authority:null,orderReference:null,orderDate:null,scope:null,challenge:null} as const;
const order={...law,ground:'order',rule:null,facts:null,authority:'The Synthetic Authority',orderReference:'1/2026',orderDate:'2026-12-21',
 scope:'Spain',challenge:'Appeal to the synthetic court'} as const;
const contactEmail='contact@example.test',english='Waitron blocked your guest menu',spanish='Waitron ha bloqueado tu carta para clientes';
const portalOrigin='http://localhost:3000',inbox=process.env.MAILPIT_TEST_URL!;
let f:Awaited<ReturnType<typeof guestMenuFixture>>,db:typeof f.db,operatorAccountId:string,operatorEmail:string;
before(async()=>{
 f=await guestMenuFixture(undefined,'production');db=f.db;
 operatorAccountId=randomUUID();operatorEmail=`operator-${operatorAccountId}@example.test`;
 await db.pool.query('INSERT INTO cloud_accounts(id) VALUES($1)',[operatorAccountId]);
 await db.pool.query("INSERT INTO cloud_credentials(account_id,email,password_hash,email_verified_at) VALUES($1,$2,'synthetic',clock_timestamp())",[operatorAccountId,operatorEmail]);
 await db.pool.query('DELETE FROM email_outbox');
});
afterEach(async()=>{await db.pool.query('DELETE FROM menu_block_emails');await db.pool.query('DELETE FROM email_outbox');});
after(async()=>db?.close());

const mailpit=()=>createLocalAccountMailer({port:Number(process.env.MAILPIT_TEST_SMTP_PORT),portalOrigin});
const drain=async(worker:EmailWorker)=>{while(await worker.runOnce()){}};
async function venue(environment:'production'|'demo'='production',name='Synthetic Bar'){
 const {venueId}=await registerGuestMenuInstallation(db.pool,f.owner,environment==='demo'?'test':'production');
 await db.pool.query('UPDATE venues SET display_name=$2 WHERE id=$1',[venueId,name]);
 if(environment==='demo')await db.pool.query("UPDATE venues SET venue_kind='demo',demo_account_id=$2,demo_expires_at=now()+interval '1 month' WHERE id=$1",[venueId,f.owner.accountId]);
 return venueId;
}
const block=(venueId:string,reasons:typeof law|typeof order=law,operator:string|undefined=operatorAccountId)=>
 transaction(db.pool,client=>blockMenuAndEmailOwner(client,db.outbox,{venueId,...reasons},{contactEmail,operatorAccountId:operator}));
const states=async(blockId:string)=>(await menuBlockOwnerEmails(db.pool,[blockId])).get(blockId);
const mails=async(kind='menu_blocked')=>(await db.pool.query('SELECT * FROM email_outbox WHERE kind=$1 ORDER BY created_at',[kind])).rows;
const due=()=>db.pool.query("UPDATE email_outbox SET available_at=clock_timestamp() WHERE status='pending'");
/** Sends every kind to the same function. */
function sender(send:()=>Promise<void>){
 const mailer={sendVerification:send,sendPasswordReset:send,sendPasswordChanged:send,sendServiceAlert:send,sendOperatorNotice:send,sendMenuBlocked:send};
 return new EmailWorker(db.pool,db.outbox,mailer);
}
const failing=(code:EmailDeliveryFailure)=>sender(async()=>{throw new EmailDeliveryError(code);});

for(const [environment,locale,reasons,subject,expected] of [
 ['production','en',law,english,'Reason: illegal content, under the Synthetic Property Act, article 17. Only its author can allow its use.'],
 ['demo','es',order,spanish,'Motivo: una orden oficial. The Synthetic Authority envió a Waitron la orden 1/2026 el 21 dic 2026. Su motivo: «Only its author can allow its use».'],
] as const)test(`the owner of a ${environment} venue gets the reasons in their language, and only the owner`,async()=>{
 const member=randomUUID();
 await db.pool.query('INSERT INTO cloud_accounts(id) VALUES($1)',[member]);
 await db.pool.query("INSERT INTO cloud_credentials(account_id,email,password_hash,email_verified_at) VALUES($1,$2,'synthetic',clock_timestamp())",[member,`member-${member}@example.test`]);
 await db.pool.query('INSERT INTO organisation_memberships(account_id,organisation_id,can_register_venues,is_owner) VALUES($1,$2,true,false)',[member,f.owner.organisationId]);
 await db.pool.query('INSERT INTO account_alert_preferences(account_id,locale) VALUES($1,$2) ON CONFLICT(account_id) DO UPDATE SET locale=EXCLUDED.locale',[f.owner.accountId,locale]);
 try{
  const name=`Bar ${randomUUID()}`,placed=await block(await venue(environment,name),reasons);
  assert.equal(await states(placed.id),'waiting');
  const [queued]=await mails();
  assert.equal(queued.payload.includes(contactEmail),false,'the stored text is encrypted');
  await drain(new EmailWorker(db.pool,db.outbox,mailpit()));
  assert.equal(await states(placed.id),'sent');
  assert.deepEqual((await mails()).map(row=>[row.payload,row.key_id]),[[null,null]],'the text is erased once sent');
  const mail=await captured(inbox,subject,f.email);
  assert.ok(mail.Text.startsWith(name));assert.ok(mail.Text.includes(expected));assert.ok(mail.Text.includes(contactEmail));
 }finally{
  await db.pool.query('DELETE FROM organisation_memberships WHERE account_id=$1',[member]);
  await db.pool.query('DELETE FROM account_alert_preferences WHERE account_id=$1',[f.owner.accountId]);
 }
});

for(const [change,sql,restore] of [
 ['no longer an owner','UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1','UPDATE organisation_memberships SET is_owner=true WHERE account_id=$1'],
 ['disabled','UPDATE cloud_accounts SET disabled_at=clock_timestamp() WHERE id=$1','UPDATE cloud_accounts SET disabled_at=NULL WHERE id=$1'],
 ['no longer verified','UPDATE cloud_credentials SET email_verified_at=NULL WHERE account_id=$1','UPDATE cloud_credentials SET email_verified_at=clock_timestamp() WHERE account_id=$1'],
 ['at another address',"UPDATE cloud_credentials SET email='moved-'||email WHERE account_id=$1","UPDATE cloud_credentials SET email=substr(email,7) WHERE account_id=$1"],
] as const)test(`a person who is ${change} gets nothing`,async()=>{
 const placed=await block(await venue());let sent=0;
 await db.pool.query(sql,[f.owner.accountId]);
 try{await drain(sender(async()=>{sent++;}));}
 finally{await db.pool.query(restore,[f.owner.accountId]);}
 assert.equal(sent,0);
 assert.equal(await states(placed.id),'cancelled');
 assert.deepEqual((await mails()).map(row=>row.payload),[null]);
});

test('an email whose block record is gone is not sent',async()=>{
 const placed=await block(await venue());let sent=0;
 await db.pool.query('DELETE FROM menu_blocks WHERE id=$1',[placed.id]);
 await drain(sender(async()=>{sent++;}));
 assert.equal(sent,0);
 assert.deepEqual((await mails()).map(row=>[row.status,row.payload]),[['cancelled',null]]);
});

test('a block lifted before its email leaves still sends the reasons',async()=>{
 const venueId=await venue(),placed=await block(venueId);
 await transaction(db.pool,client=>liftMenuBlock(client,venueId));
 let sent=0;await drain(sender(async()=>{sent++;}));
 assert.equal(sent,1);assert.equal(await states(placed.id),'sent');
});

test('a block that rolls back queues nothing, and a venue without an owner is still blocked',async()=>{
 const venueId=await venue();
 await assert.rejects(transaction(db.pool,async client=>{
  await blockMenuAndEmailOwner(client,db.outbox,{venueId,...law},{contactEmail});throw new Error('synthetic rollback');
 }),/synthetic rollback/);
 assert.equal((await mails()).length,0);
 await db.pool.query('UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1',[f.owner.accountId]);
 try{
  const placed=await block(venueId);
  assert.equal(await states(placed.id),undefined);assert.equal((await mails()).length,0);
  assert.equal((await db.pool.query('SELECT 1 FROM menu_blocks WHERE id=$1 AND lifted_at IS NULL',[placed.id])).rowCount,1);
 }finally{await db.pool.query('UPDATE organisation_memberships SET is_owner=true WHERE account_id=$1',[f.owner.accountId]);}
});

async function delays(kind:string,failures:number){
 const worker=failing('delivery_failed'),found:number[]=[];
 for(let i=0;i<failures;i++){
  await due();assert.equal(await worker.runOnce(),true);
  const {rows:[row]}=await db.pool.query(`SELECT status,round(extract(epoch FROM available_at-clock_timestamp()))::integer AS wait FROM email_outbox WHERE kind=$1`,[kind]);
  if(row.status!=='pending'){found.push(-1);break;}
  found.push(row.wait);
 }
 return found;
}

test('a block email is retried quickly, then every four hours for seven days, and survives a long outage',async()=>{
 const placed=await block(await venue());
 const {rows:[{days}]}=await db.pool.query("SELECT extract(epoch FROM expires_at-created_at)/86400 AS days FROM email_outbox WHERE kind='menu_blocked'");
 assert.equal(Math.round(Number(days)*1000)/1000,7);
 const waits=await delays('menu_blocked',45);
 assert.deepEqual(waits.slice(0,11),[30,60,120,240,480,960,1920,3840,7680,14400,14400]);
 assert.ok(waits.slice(9).every(wait=>wait===14400));
 assert.ok(waits.reduce((sum,wait)=>sum+wait)>5.9*86400,'45 failures span nearly six days');
 assert.equal(await states(placed.id),'waiting');assert.equal((await mails('operator_notice')).length,0);
 let sent=0;await due();await drain(sender(async()=>{sent++;}));
 assert.equal(sent,1);assert.equal(await states(placed.id),'sent');
});

test('every other kind still stops after eight tries on its old schedule',async()=>{
 await transaction(db.pool,client=>db.outbox.enqueue(client,'password_changed',{email:f.email}));
 assert.deepEqual(await delays('password_changed',20),[30,60,120,240,480,900,900,-1]);
 const {rows:[row]}=await db.pool.query('SELECT status,attempts,payload FROM email_outbox');
 assert.deepEqual(row,{status:'failed',attempts:8,payload:null});
 await transaction(db.pool,client=>db.outbox.enqueue(client,'password_changed',{email:f.email}));
 await assert.rejects(db.pool.query("UPDATE email_outbox SET attempts=9 WHERE status='pending'"),{code:'23514'});
});

test('a rejected email alerts the operator once, and a failed alert raises no other',async()=>{
 const venueId=await venue(),placed=await block(venueId);
 await drain(failing('delivery_rejected'));
 assert.equal(await states(placed.id),'failed');
 assert.deepEqual((await mails()).map(row=>row.payload),[null]);
 const alerts=await mails('operator_notice');
 assert.deepEqual(alerts.map(row=>row.status),['failed'],'the same relay refused the alert, and nothing followed it');
 await drain(failing('delivery_rejected'));
 assert.equal((await db.pool.query('SELECT 1 FROM email_outbox')).rowCount,2);
});

for(const [name,expire] of [
 ['expires while waiting',"UPDATE email_outbox SET expires_at=clock_timestamp() WHERE kind='menu_blocked'"],
 ['runs out of tries after crashes',"UPDATE email_outbox SET attempts=100 WHERE kind='menu_blocked'"],
] as const)test(`an email that ${name} alerts the operator in Mailpit`,async()=>{
 const venueId=await venue(),placed=await block(venueId);
 await db.pool.query(expire);
 await drain(new EmailWorker(db.pool,db.outbox,mailpit()));
 assert.equal(await states(placed.id),'failed');
 assert.deepEqual((await mails()).map(row=>row.payload),[null]);
 assert.deepEqual((await mails('operator_notice')).map(row=>row.status),['sent']);
 const list=await (await fetch(`${inbox}/api/v1/search?query=${venueId}`)).json() as {messages:{Subject:string;To:{Address:string}[]}[]};
 assert.deepEqual(list.messages.map(m=>[m.To[0]!.Address,m.Subject]),[[operatorEmail,'Waitron Cloud: menu block email not delivered']]);
});

test('an email that expires during its last try alerts the operator once',async()=>{
 await block(await venue());
 const worker=sender(async()=>{
  await db.pool.query("UPDATE email_outbox SET expires_at=clock_timestamp() WHERE kind='menu_blocked'");
  throw new EmailDeliveryError('delivery_failed');
 });
 assert.equal(await worker.runOnce(),true);
 assert.deepEqual((await mails()).map(row=>row.status),['expired']);
 assert.equal((await mails('operator_notice')).length,1);
});

test('an email that expires between its claim and its sending alerts the operator once',async()=>{
 await block(await venue());
 // The first authority check runs after the claim and before the expiry check.
 const pool=Object.create(db.pool,{connect:{value:async()=>{
  const client=await db.pool.connect();
  return new Proxy(client,{get(target,key){
   if(key!=='query'){const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value;}
   return async(sql:string,values?:unknown[])=>{
    if(sql.includes('JOIN menu_blocks b ON'))await db.pool.query("UPDATE email_outbox SET expires_at=clock_timestamp() WHERE kind='menu_blocked' AND expires_at>clock_timestamp()");
    return target.query(sql,values);
   };
  }});
 }}});
 const send=async()=>assert.fail('unexpected email');
 assert.equal(await new EmailWorker(pool,db.outbox,{sendVerification:send,sendPasswordReset:send,sendPasswordChanged:send,sendServiceAlert:send,sendMenuBlocked:send}).runOnce(),true);
 assert.deepEqual((await mails()).map(row=>[row.status,row.payload]),[['expired',null]]);
 assert.equal((await mails('operator_notice')).length,1);
});

test('without a usable operator account a failure is still listed',async()=>{
 for(const operator of [undefined,randomUUID()]){
  const placed=await transaction(db.pool,async client=>blockMenuAndEmailOwner(client,db.outbox,{venueId:await venue(),...law},{contactEmail,operatorAccountId:operator}));
  await drain(failing('delivery_rejected'));
  assert.equal(await states(placed.id),'failed');
 }
 assert.equal((await mails('operator_notice')).length,0);
});

test('wrong mail settings are retried, not treated as final',async()=>{
 const placed=await block(await venue());
 const unused=async()=>assert.fail('unexpected email');
 const old=new EmailWorker(db.pool,db.outbox,{sendVerification:unused,sendPasswordReset:unused,sendPasswordChanged:unused,sendServiceAlert:unused});
 assert.equal(await old.runOnce(),true);
 assert.deepEqual((await mails()).map(row=>[row.status,row.last_error]),[['pending','delivery_configuration']]);
 await due();await drain(sender(async()=>{}));
 assert.equal(await states(placed.id),'sent');
});

test('the real provider path sends the email, even after many tries',async()=>{
 const placed=await block(await venue()),config=sesConfig(),smtp=await tlsSmtp();
 try{
  await db.pool.query("UPDATE email_outbox SET attempts=40,failures=40 WHERE kind='menu_blocked'");
  await drain(new EmailWorker(db.pool,db.outbox,createSmtpAccountMailer({...smtpConfig,port:smtp.port},{ca:smtp.cert},config),{ses:{config,recipientKeys}}));
  assert.equal(await states(placed.id),'sent');
  assert.deepEqual(smtp.captured.map(mail=>mail.to),[[f.email]]);
  assert.match(smtp.captured[0]!.raw,/^Subject: Waitron blocked your guest menu\r?$/m);
  assert.deepEqual((await db.pool.query('SELECT attempt FROM mail_attempts')).rows,[{attempt:41}]);
 }finally{await smtp.close();}
});

test('history cleanup keeps the outcome while the block is recorded',async()=>{
 const placed=await block(await venue());
 await drain(sender(async()=>{}));
 await db.pool.query("UPDATE email_outbox SET created_at='2020-01-01',expires_at='2020-01-08',finished_at='2020-01-02'");
 const policy=parseHistoryCleanupPolicy({cutoffs:{emailDeliveries:'2025-01-01T00:00:00.000Z'}});
 const report=()=>new HistoryCleanup(db.pool).run(policy,{apply:true});
 await report();
 assert.equal(await states(placed.id),'sent');
 await db.pool.query('DELETE FROM menu_blocks WHERE id=$1',[placed.id]);
 await report();
 assert.equal((await mails()).length,0);
});
