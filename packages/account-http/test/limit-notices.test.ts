import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {EmailWorker,createLocalAccountMailer} from '@waitron-cloud/registration';
import {startGuestMenuAuthority} from '@waitron-cloud/remote-access/guest-menu';
import {guestMenuFixture,publicMenuHost} from '../../remote-access/test/fixtures/guest-menu.ts';

test('only the gateway can report the first refusal and a failed enqueue leaves the day open',async t=>{
 const {db,owner,email,venueId,installationId}=await guestMenuFixture();
 t.after(()=>db.close());
 const host='sol.menu.example.test';
 await publicMenuHost(db.pool,{venueId,installationId},host);
 const cell=(await db.pool.query('SELECT cell_id FROM remote_placements WHERE venue_id=$1',[venueId])).rows[0].cell_id;
 const route=[venueId,installationId,cell,host].join('/');
 await db.pool.query("UPDATE venues SET display_name='Cafe Sun' WHERE id=$1",[venueId]);
 const start=async(source:string,operator=owner.accountId)=>{
  const server=await startGuestMenuAuthority(db.pool.options,'127.0.0.1',0,undefined,undefined,
   {source,notify:async(pool,placement,at)=>{
    const {gatewayFull}=await import('../src/limit-notices.ts');
    return gatewayFull(pool,db.rateKey,db.outbox,operator,placement,at);
   }});
  t.after(()=>server.close());
  return async (where=route,at='2026-12-27T23:59:59.000Z')=>
   (await fetch('http://127.0.0.1:'+server.port+'/busy/'+where+'/'+at,{method:'POST'})).status;
 };
 const refused=await start('10.79.0.4'),report=await start('127.0.0.1');
 assert.equal(await refused(),404);
 assert.equal(await report(route.replace(cell,randomUUID())),404);
 assert.equal(await report(route.replace(host,'other.example.test')),404);
 const notices=async()=>(await db.pool.query("SELECT * FROM email_outbox WHERE kind='operator_notice' ORDER BY created_at")).rows.map(row=>db.outbox.open(row));
 assert.deepEqual(await notices(),[]);
 const unconfigured=await start('127.0.0.1','');
 const warn=t.mock.method(console,'warn',()=>{});
 assert.equal(await unconfigured(route,'2026-12-26T23:59:59.000Z'),204);
 assert.equal(await unconfigured(route,'2026-12-26T23:59:59.000Z'),204);
 assert.equal(warn.mock.callCount(),1);
 assert.ok(warn.mock.calls[0]!.arguments.join(' ').includes('connections'));
 assert.deepEqual(await notices(),[]);
 assert.equal(await unconfigured(route,'2026-12-26T23:59:59.000Z/open-4'),204);
 assert.deepEqual(warn.mock.calls[1]!.arguments.slice(1),['open-4',cell,'2026-12-26T23:59:59.000Z']);
 const fail=t.mock.method(db.outbox,'enqueue',async()=>{throw Error('mail unavailable');});
 assert.equal(await report(),503);fail.mock.restore();
 assert.deepEqual(await Promise.all([report(),report()]),[204,204]);
 assert.deepEqual(await notices(),[{email,accountId:owner.accountId,locale:'en',event:'gateway_full',venueId,venueName:'Cafe Sun',at:'2026-12-27T23:59:59.000Z'}]);
 assert.equal(await report(route,'2026-12-28T00:00:00.000Z'),204);
 assert.equal((await notices()).length,2);
 const at='2026-12-27T23:59:59.000Z';
 for(const bad of ['other','orders-0','orders-9007199254740992','checks/more'])assert.equal(await report(route,at+'/'+bad),404);
 const other=await guestMenuFixture(db);
 await db.pool.query("INSERT INTO remote_placements(venue_id,installation_id,cell_id,address,peer_public_key,port) VALUES($1,$2,$3,'10.77.7.3','second-peer',443)",[other.venueId,other.installationId,cell]);
 const name='second.menu.example.test';
 await db.pool.query("INSERT INTO remote_hostnames(hostname,venue_id,kind,assigned_hostname) VALUES($1,$2,'public',$1)",[name,other.venueId]);
 await db.pool.query("UPDATE remote_hostnames SET assigned_hostname='printed.example.test' WHERE venue_id=$1 AND kind='public'",[other.venueId]);
 assert.equal(await report([other.venueId,other.installationId,cell,'printed.example.test'].join('/'),at),204);
 const chosen='sol.example.test';
 await db.pool.query('INSERT INTO venue_names(venue_id,hostname) VALUES($1,$2)',[other.venueId,chosen]);
 assert.equal(await report([other.venueId,other.installationId,cell,chosen].join('/'),at),204);
 assert.equal(await report([venueId,installationId,cell,chosen].join('/'),at),404);
 const second=[other.venueId,other.installationId,cell,name].join('/');
 for(const limit of ['orders-72','checks','menus','ordering']){
  assert.deepEqual(await Promise.all([report(route,at+'/'+limit),report(route,at+'/'+limit)]),[204,204]);
  assert.equal(await report(second,at+'/'+limit),204);
 }
 assert.equal(await report(second,at+'/orders-60'),204);
 await db.pool.query("INSERT INTO account_alert_preferences(account_id,locale) VALUES($1,'es') ON CONFLICT(account_id) DO UPDATE SET locale='es'",[owner.accountId]);
 assert.equal(await report(second,'2026-12-28T00:00:00.000Z/checks'),204);
 const rates=(await notices()).flatMap(m=>'limit' in m&&'venueId' in m?[[m.limit,m.venueId]]:[]);
 assert.deepEqual(rates,[['orders-72',venueId],['checks',venueId],['menus',venueId],['ordering',venueId],['checks',other.venueId]]);
 for(const bad of ['open-0','burst-1.5','early','early-02','open-9007199254740992'])assert.equal(await report(route,at+'/'+bad),404);
 assert.equal(await refused(route,at+'/open-3'),404);
 assert.equal(await report(route.replace(cell,randomUUID()),at+'/open-3'),404);
 for(const limit of ['open-3','burst-4','early-321']){
  assert.deepEqual(await Promise.all([report(route,at+'/'+limit),report(second,at+'/'+limit)]),[204,204]);
 }
 assert.equal(await report(route,at+'/open-8'),204);
 await db.pool.query("UPDATE account_alert_preferences SET locale='en' WHERE account_id=$1",[owner.accountId]);
 for(const limit of ['open-1','burst-2','early-320'])assert.equal(await report(route,'2026-12-28T00:00:00.000Z/'+limit),204);
 const warnings=(await notices()).slice(7);
 assert.deepEqual(warnings.map(m=>'limit' in m?m.limit:null),['open-3','burst-4','early-321','open-1','burst-2','early-320']);
 for(const m of warnings)assert.ok(!('venueId' in m)&&!('venueName' in m)&&m.email===email);
 const worker=new EmailWorker(db.pool,db.outbox,createLocalAccountMailer({port:Number(process.env.MAILPIT_TEST_SMTP_PORT)}));
 for(let i=0;i<16&&await worker.runOnce();i++){}
 const inbox=process.env.MAILPIT_TEST_URL;
 const {messages}=await (await fetch(inbox+'/api/v1/messages')).json() as {messages:{ID:string;Subject:string;To:{Address:string}[]}[]};
 const texts=await Promise.all(messages.filter(m=>m.To.some(to=>to.Address===email)).map(async m=>
  ((await (await fetch(inbox+'/api/v1/message/'+m.ID)).json()) as {Text:string}).Text));
 for(const pattern of [/3 rechazos.*200/,/4 rechazos.*400.*10 segundos/,/321 de 400/,/1 refusal.*200/,/2 refusals.*400.*10 seconds/,/320 of 400/]){
  const warning=texts.find(text=>pattern.test(text));
  assert.ok(warning,String(pattern));assert.doesNotMatch(warning,/Cafe Sun|example.test|127\.0\.0/);
  assert.match(warning,/01:00|00:59/);
 }
 const mail=messages.find(m=>m.To.some(to=>to.Address===email)&&m.Subject==='Waitron Cloud: visitors turned away');
 const order=messages.find(m=>m.To.some(to=>to.Address===email)&&m.Subject==='Waitron Cloud: collection order limit');
 assert.ok(order);
 const body=await (await fetch(inbox+'/api/v1/message/'+order.ID)).json() as {Text:string};
 assert.match(body.Text,/gateway.*UTC/);
 assert.match(body.Text,/72 collection orders in 10 minutes/);assert.match(body.Text,/Cafe Sun/);assert.match(body.Text,/Central European Time/);
 const price=messages.find(m=>m.To.some(to=>to.Address===email)&&m.Subject==='Waitron Cloud: límite de consultas de precios');
 assert.ok(price);
 const spanish=await (await fetch(inbox+'/api/v1/message/'+price.ID)).json() as {Text:string};
 assert.match(spanish.Text,/60 consultas de precios para recogida por minuto/);
 assert.match(spanish.Text,/todos los restaurantes de esta pasarela durante el día UTC/);
 assert.ok(mail,JSON.stringify(messages.map(m=>m.Subject)));
 const {Text}=await (await fetch(inbox+'/api/v1/message/'+mail.ID)).json() as {Text:string};
 assert.match(Text,/Cafe Sun/);assert.match(Text,/400/);assert.match(Text,/Central European Time/);
});
