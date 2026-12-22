import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {after,before,beforeEach,test} from 'node:test';
import type {HttpBindings} from '@hono/node-server';
import {createAccountApp} from '../src/app.ts';
import {guestMenuFixture,publicMenuHost} from '../../remote-access/test/fixtures/guest-menu.ts';
import type {database} from './fixtures.ts';

const origin='https://cloud.example.test',contactEmail='contact@example.test';
const company={name:'Synthetic SL',address:'1 Synthetic Street',taxNumber:'B00000000',registerEntry:'Synthetic register, page 1'};
const report={address:'https://unknown.example.test/lunch',explanation:'The photo is mine.\nI never allowed it.',childAbuse:false,name:'Synthetic Guest',email:'Guest@Example.test',goodFaith:true,locale:'es'};
const contact={message:'Where is the invoice?',email:'guest@example.test',locale:'en'};
let f:Awaited<ReturnType<typeof guestMenuFixture>>,db:Awaited<ReturnType<typeof database>>;
before(async()=>{f=await guestMenuFixture();db=f.db;});
beforeEach(async()=>{await db.pool.query('TRUNCATE account_rate_limits');await db.pool.query('DELETE FROM email_outbox');});
after(async()=>db?.close());

type Config=Parameters<typeof createAccountApp>[0]['config'];
const create=(config:Partial<Config>={},options:Partial<Parameters<typeof createAccountApp>[0]>={})=>createAccountApp({pool:db.pool,outbox:db.outbox,...options,
 config:{portalOrigin:origin,production:false,rateKey:db.rateKey,trustedProxyIps:[],contactEmail,...config}});
const post=(path:string,body:unknown,{app=create(),headers={},peer='192.0.2.4'}:{app?:ReturnType<typeof create>;headers?:Record<string,string>;peer?:string}={})=>
 app.request(origin+path,{method:'POST',headers:{origin,'content-type':'application/json',...headers},body:JSON.stringify(body)},{incoming:{socket:{remoteAddress:peer}}} as HttpBindings);
const queued=async()=>(await db.pool.query("SELECT * FROM email_outbox WHERE kind IN ('contact_message','report_receipt') ORDER BY kind")).rows.map(row=>({kind:row.kind,...db.outbox.open(row)}));
const answer=async(response:Response)=>[response.status,await response.json()];

test('a report queues what was typed for us and a receipt that repeats none of it',async()=>{
 assert.deepEqual(await answer(await post('/api/report',report,{app:create({},{operatorAccountId:''})})),[202,{status:'accepted'}]);
 const [message,receipt,...rest]=await queued() as unknown as {sentAt:string}[];
 assert.deepEqual(message,{kind:'contact_message',email:contactEmail,locale:'es',form:'report',address:report.address,text:report.explanation,childAbuse:false,name:report.name,from:'guest@example.test',sentAt:message!.sentAt});
 assert.deepEqual(receipt,{kind:'report_receipt',email:'guest@example.test',locale:'es',sentAt:message!.sentAt});
 assert.deepEqual(rest,[]);
});

test('a contact message queues only the message to us, and names the operator to alert',async()=>{
 assert.deepEqual(await answer(await post('/api/contact',contact,{app:create({},{operatorAccountId:f.owner.accountId})})),[202,{status:'accepted'}]);
 const [message,...rest]=await queued() as unknown as {sentAt:string}[];
 assert.deepEqual(message,{kind:'contact_message',email:contactEmail,locale:'en',form:'contact',address:null,text:contact.message,childAbuse:false,name:null,from:contact.email,sentAt:message!.sentAt});
 assert.deepEqual(rest,[]);
 assert.deepEqual((await db.pool.query('SELECT form,alert_account_id FROM contact_messages')).rows,[{form:'contact',alert_account_id:f.owner.accountId}]);
});

for(const kind of ['contact_message','report_receipt'])test(`when the ${kind} cannot be queued, neither email is`,async()=>{
 await db.pool.query(`ALTER TABLE email_outbox ADD CONSTRAINT synthetic_failure CHECK (kind<>'${kind}')`);
 try{assert.deepEqual(await answer(await post('/api/report',report)),[503,{error:'temporarily_unavailable'}]);}
 finally{await db.pool.query('ALTER TABLE email_outbox DROP CONSTRAINT synthetic_failure');}
 assert.deepEqual(await queued(),[]);
});

test('a report of child abuse needs no name or email, and gets a receipt only with an email',async()=>{
 const {name:_,email:__,...anonymous}={...report,childAbuse:true};
 for(const [body,kinds] of [[anonymous,['contact_message']],[{...anonymous,name:' ',email:''},['contact_message']],[{...anonymous,email:'guest@example.test'},['contact_message','report_receipt']]] as const){
  assert.equal((await post('/api/report',body)).status,202);
  assert.deepEqual((await queued()).map(mail=>mail.kind),kinds);
  await db.pool.query('DELETE FROM email_outbox');
 }
});

test('the reply gives the menu of a dish on a public host in our records',async()=>{
 const host=`menu-${randomUUID()}.example.test`;
 await publicMenuHost(db.pool,f,host);
 assert.deepEqual(await answer(await post('/api/report',{...report,address:`https://${host}/bar/lunch/dish/${randomUUID()}`})),[202,{status:'accepted',menuUrl:`https://${host}/bar/lunch`}]);
});

test('invalid forms are refused and queue nothing',async()=>{
 const without=(body:object,field:string)=>Object.fromEntries(Object.entries(body).filter(([key])=>key!==field));
 for(const body of [...Object.keys(report).map(field=>without(report,field)),{...report,extra:true},{...report,goodFaith:false},{...report,goodFaith:'true'},{...report,childAbuse:'true'},{...report,locale:'ca'},
  {...report,name:' '},{...report,email:'guest'},{...report,childAbuse:true,email:'guest'},{...report,childAbuse:true,name:7},{...report,explanation:' '},{...report,explanation:'x'.repeat(5001)},{...report,address:'x'.repeat(2001)},
  {...report,address:'https://a.test/\nEmail: x'},{...report,name:'Guest\r\nBcc: x'},{...report,email:'guest@example.test\r\nBcc: x@example.test'},{...report,email:'guest@example.test\n'},{...report,turnstileToken:7}])
  assert.deepEqual(await answer(await post('/api/report',body)),[400,{error:'invalid_input'}],JSON.stringify(body).slice(0,200));
 for(const body of [...Object.keys(contact).map(field=>without(contact,field)),{...contact,name:'x'},{...contact,message:' '},{...contact,message:'x'.repeat(5001)},{...contact,email:''}])
  assert.deepEqual(await answer(await post('/api/contact',body)),[400,{error:'invalid_input'}],JSON.stringify(body).slice(0,200));
 for(const [path,body] of [['/api/report',report],['/api/contact',contact]] as const){
  for(const headers of [{origin:'https://other.example.test'},{origin:''}])assert.deepEqual(await answer(await post(path,body,{headers})),[403,{error:'forbidden'}]);
  assert.equal((await create().request(origin+path,{headers:{origin}},{incoming:{socket:{remoteAddress:'192.0.2.4'}}} as HttpBindings)).status,405);
 }
 assert.deepEqual(await queued(),[]);
});

test('the longest allowed report is accepted in any script',async()=>{
 assert.equal((await post('/api/report',{...report,address:'菜'.repeat(2000),explanation:'菜'.repeat(5000),name:'菜'.repeat(200)})).status,202);
});

test('each form answers only where its settings allow it',async()=>{
 const status=async(config:Partial<Config>)=>[(await post('/api/report',report,{app:create(config)})).status,(await post('/api/contact',contact,{app:create(config)})).status];
 assert.deepEqual(await status({contactEmail:undefined,company}),[404,404]);
 assert.deepEqual(await status({}),[202,202]);
 assert.deepEqual(await status({production:true}),[202,404]);
 assert.deepEqual(await status({production:true,company}),[202,202]);
});

const codes=async(count:number,next:(index:number)=>Promise<Response>|Response)=>{const found:number[]=[];for(let i=0;i<count;i++)found.push((await next(i)).status);return found;};
const accepted=(count:number)=>Array<number>(count).fill(202);

for(const [path,body] of [['/api/report',report],['/api/contact',contact]] as const)test(`${path} limits each connection`,async()=>{
 assert.deepEqual(await codes(10,index=>post(path,{...body,email:`guest-${index}@example.test`})),accepted(10));
 const refused=await post(path,body);
 assert.deepEqual(await answer(refused),[429,{error:'rate_limited'}]);assert.ok(Number(refused.headers.get('retry-after'))>0);
});

test('contact messages naming one email address are all accepted',async()=>{
 assert.deepEqual(await codes(11,index=>post('/api/contact',contact,{peer:`198.51.100.${index}`})),accepted(11));
});

test('a mailbox gets ten receipts a day, and its later reports are still accepted',async()=>{
 await codes(10,()=>post('/api/report',{...report,email:'other@example.test'}));
 assert.equal((await post('/api/report',report)).status,429,'a refused connection leaves the receipts of this mailbox alone');
 await db.pool.query('DELETE FROM email_outbox');
 assert.deepEqual(await codes(11,index=>post('/api/report',{...report,email:`guest+${index}@example.test`},{peer:`198.51.100.${index}`})),accepted(11));
 const mails=await queued() as unknown as {kind:string;email:string;from?:string}[],typed=Array.from({length:11},(_,index)=>`guest+${index}@example.test`);
 assert.deepEqual(mails.filter(mail=>mail.kind==='contact_message').map(mail=>mail.from).sort(),[...typed].sort());
 assert.deepEqual(mails.filter(mail=>mail.kind==='report_receipt').map(mail=>mail.email).sort(),typed.slice(0,10).sort());
});

test('reports that fail to queue leave the receipts of their mailbox alone',async()=>{
 await db.pool.query("ALTER TABLE email_outbox ADD CONSTRAINT synthetic_failure CHECK (kind<>'report_receipt')");
 try{assert.deepEqual(await codes(10,()=>post('/api/report',report)),Array(10).fill(503));}
 finally{await db.pool.query('ALTER TABLE email_outbox DROP CONSTRAINT synthetic_failure');}
 assert.equal((await post('/api/report',report,{peer:'198.51.100.1'})).status,202);
 assert.deepEqual((await queued()).map(mail=>mail.kind),['contact_message','report_receipt']);
});

test('reports sent at once from one mailbox share its ten receipts',async()=>{
 const replies=await Promise.all(Array.from({length:12},(_,index)=>post('/api/report',report,{peer:`198.51.100.${index}`})));
 assert.deepEqual(replies.map(reply=>reply.status),accepted(12));
 const kinds=(await queued()).map(mail=>mail.kind);
 assert.deepEqual(['contact_message','report_receipt'].map(kind=>kinds.filter(found=>found===kind).length),[12,10]);
});

test('the human checks of the forms do not use up those of sign-up',async()=>{
 let action='refused';
 const app=create({turnstile:{siteKey:'test-site',secretKey:'test-secret'}},{turnstileFetch:async()=>Response.json({success:true,hostname:'cloud.example.test',action})});
 const check=(index:number)=>post(...(index%2?['/api/report',{...report,turnstileToken:`form-${index}`}]:['/api/contact',{...contact,turnstileToken:`form-${index}`}]) as [string,object],{app});
 assert.deepEqual(await codes(20,check),Array(20).fill(400));
 for(const index of [20,21])assert.deepEqual(await answer(await check(index)),[429,{error:'rate_limited'}]);
 action='signup';
 assert.equal((await post('/api/account/signup/request',{email:'new@example.test',turnstileToken:'signup'},{app})).status,202);
});

test('the human check runs for each form under its own name',async()=>{
 let action='signup';
 const app=create({turnstile:{siteKey:'test-site',secretKey:'test-secret'}},{turnstileFetch:async()=>Response.json({success:true,hostname:'cloud.example.test',action})});
 for(const [path,body,name,other] of [['/api/report',report,'report','contact'],['/api/contact',contact,'contact','report']] as const){
  // As many as the connection may send, so a refused check must not have spent any of them.
  for(let i=0;i<10;i++)assert.deepEqual(await answer(await post(path,body,{app})),[400,{error:'browser_check_failed'}]);
  action=other;assert.deepEqual(await answer(await post(path,{...body,turnstileToken:`${name}-wrong`},{app})),[400,{error:'browser_check_failed'}]);
  assert.deepEqual(await queued(),[]);
  action=name;assert.equal((await post(path,{...body,turnstileToken:`${name}-right`},{app})).status,202);
  await db.pool.query('DELETE FROM email_outbox');
 }
});

test('nothing typed is logged, whether the form is accepted, refused or fails',async t=>{
 const lines:string[]=[];
 for(const method of ['log','info','warn','error','debug'] as const)t.mock.method(console,method,(...values:unknown[])=>{lines.push(values.map(String).join(' '));});
 for(const stream of [process.stdout,process.stderr])t.mock.method(stream,'write',(chunk:unknown)=>{lines.push(String(chunk));return true;});
 const statuses=[(await post('/api/report',report)).status,(await post('/api/report',{...report,goodFaith:false})).status];
 await db.pool.query("ALTER TABLE email_outbox ADD CONSTRAINT synthetic_failure CHECK (kind<>'contact_message') NOT VALID");
 try{statuses.push((await post('/api/report',report)).status);}
 finally{await db.pool.query('ALTER TABLE email_outbox DROP CONSTRAINT synthetic_failure');}
 t.mock.restoreAll();
 assert.deepEqual(statuses,[202,400,503]);
 for(const value of [report.address,'The photo is mine.',report.name,'guest@example.test'])assert.equal(lines.join('\n').toLowerCase().includes(value.toLowerCase()),false,value);
});
