import assert from 'node:assert/strict';
import {generateKeyPairSync,randomUUID,sign,type KeyObject} from 'node:crypto';
import {after,before,beforeEach,test} from 'node:test';
import {setTimeout} from 'node:timers/promises';
import type {Pool,PoolClient} from 'pg';
import {database} from '../../account-http/test/fixtures.ts';
import {RegistrationStore,SignupStore,transaction} from '../src/index.ts';
import {createLeaseIssuer,encodeMachine,type SignedEnvelope} from '../src/installation-proof.ts';
import {InstallationStore} from '../src/installations.ts';
import {switchPreparationVenue} from '../src/pairing.ts';

const origin='https://cloud.example.test',taxId='B12345674';
const issuer=createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'));
type Account={accountId:string;organisationId:string};
type Kind='live'|'preparation'|'demo';
type Box=Awaited<ReturnType<typeof venue>>;
let db:Awaited<ReturnType<typeof database>>,store:InstallationStore,other:InstallationStore,owner:Account,own:Box;

const newKey=()=>{
  const key=generateKeyPairSync('ed25519');
  return {key:key.privateKey,publicKey:key.publicKey.export({type:'spki',format:'der'}).toString('base64url')};
};
async function account():Promise<Account>{
  const email=`${randomUUID()}@example.test`,signup=new SignupStore(db.pool,db.outbox);await signup.request(email);
  const mail=db.outbox.open((await db.pool.query('SELECT * FROM email_outbox ORDER BY created_at DESC LIMIT 1')).rows[0]);
  assert.ok('token' in mail);
  return signup.complete(mail.token,{password:'a long enough local test password',organisationName:email,legalBusinessName:email,countryCode:'ES'});
}
async function secondOrganisation():Promise<Account>{
  const organisationId=randomUUID();
  await db.pool.query("INSERT INTO organisations(id,name) VALUES($1,'Second')",[organisationId]);
  await db.pool.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner,can_register_venues,owner_since) VALUES($1,$2,true,true,clock_timestamp())',[owner.accountId,organisationId]);
  return {...owner,organisationId};
}
async function venue(name:string|null,kind:Kind,{taxNumber=taxId,country='ES',letters=null,by}:{taxNumber?:string|null;country?:string;letters?:string|null;by?:Account}={}){
  by??=await secondOrganisation();
  const {key,publicKey}=newKey();
  const legalBusinessId=(await db.pool.query(`INSERT INTO legal_businesses(id,organisation_id,name,country_code,tax_number) VALUES($1,$2,'Sol SL',$3,$4)
    ON CONFLICT(organisation_id) DO UPDATE SET country_code=$3,tax_number=$4 RETURNING id`,[randomUUID(),by.organisationId,country,taxNumber])).rows[0].id;
  const registration=new RegistrationStore(db.pool),binding={operationId:randomUUID(),installationKey:publicKey,venueId:'',environment:'test',organisationId:by.organisationId,legalBusinessId};
  await registration.start(binding);await registration.approveCloud(binding,by.accountId);await registration.approveLocal(binding,randomUUID());
  const box=await registration.complete(binding);
  await db.pool.query(`UPDATE venues SET display_name=$2,environment=CASE WHEN $3='live' THEN 'production' ELSE 'test' END,
    venue_kind=NULLIF($3,'live'),demo_account_id=CASE WHEN $3='demo' THEN $4::uuid END,
    demo_expires_at=CASE WHEN $3='demo' THEN clock_timestamp()+interval '1 day' END,invoice_letters=$5,invoice_letters_tax_number=$6
    WHERE id=$1`,[box.venueId,name,kind,by.accountId,letters,letters===null?null:taxNumber]);
  return {...box,key,lease:(await store.execute('renew',envelope({...box,key},'renew','{}'))).lease!};
}
function envelope(box:{installationId:string;key:KeyObject;lease?:SignedEnvelope},action:'renew'|'configuration',body:string,key=box.key){
  const bytes=encodeMachine({origin,action,installationId:box.installationId,operationId:randomUUID(),issuedAt:Date.now(),
    lease:action==='renew'?'':JSON.stringify(box.lease),body});
  return {payload:bytes.toString('base64url'),signature:sign(null,bytes,key).toString('base64url')};
}
const question=(letters?:string,asked=taxId)=>JSON.stringify({servicesVersion:2,sameTaxId:{taxId:asked,...(letters!==undefined&&{letters})}});
const ask=async(box:Box,letters?:string,asked=taxId,using=store)=>
  (await using.execute('configuration',envelope(box,'configuration',question(letters,asked)))).sameTaxId;
const kept=async(box:Box)=>(await db.pool.query('SELECT invoice_letters FROM venues WHERE id=$1',[box.venueId])).rows[0].invoice_letters;
const goLive=(box:Box)=>transaction(db.pool,client=>switchPreparationVenue(client,{accountId:owner.accountId,venueId:box.venueId,
  sourceInstallationId:box.installationId,publicKey:newKey().publicKey},async()=>{}));
const disconnect=(box:Box)=>db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[box.installationId]);

/** Runs `check` once every request waits for what `hold` locked, then lets them finish. */
async function whileHeld(hold:(client:PoolClient)=>Promise<unknown>,start:()=>Promise<unknown>[],check?:(client:PoolClient)=>Promise<unknown>){
  const holder=await db.pool.connect();let pending:Promise<unknown>[]=[];
  try{
    await holder.query('BEGIN');await hold(holder);
    pending=start();for(const request of pending)request.catch(()=>{});
    for(const end=Date.now()+5000;;await setTimeout(10)){
      const waiting=await db.pool.query("SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock'",[db.schema]);
      if(waiting.rowCount===pending.length)break;
      assert.ok(Date.now()<end,'every request waits for a lock');
    }
    await check?.(holder);
  }finally{await holder.query('ROLLBACK');holder.release();}
  return Promise.all(pending);
}

before(async()=>{db=await database();store=new InstallationStore(db.pool,issuer,origin);other=new InstallationStore(db.secondPool,issuer,origin);});
after(async()=>db?.close());
beforeEach(async()=>{owner=await account();own=await venue('Own','preparation',{by:owner});});

test('a live venue with the same tax ID is listed, however it is spelled',async()=>{
  await venue('Bar A','live',{taxNumber:'b-1234 5674',letters:''});
  await venue('Bar C','live',{letters:'C3'});
  await venue('Unknown letters','live');
  await venue('Another tax ID','live',{taxNumber:'B99999997',letters:'Z9'});
  await venue('Another country','live',{country:'PT',letters:'P1'});
  const expected=[{name:'Bar A',letters:''},{name:'Bar C',letters:'C3'},{name:'Unknown letters',letters:null}];
  assert.deepEqual(await ask(own),expected);
  assert.deepEqual(await ask(own,undefined,'b 12345-674'),expected);
  assert.equal(await kept(own),null,'a question without letters keeps none');
});

test("another account's tax ID gets the same answer as nobody's",async()=>{
  const stranger=await account();
  const theirs=await venue('Theirs','live',{letters:'B2',by:stranger});
  const read=async(asked:string)=>{
    const {lastContactAt,...answer}=await store.execute('configuration',envelope(own,'configuration',question('B2',asked)));
    assert.ok(lastContactAt);return JSON.stringify(answer);
  };
  const theirsAsked=await read(taxId);
  assert.equal(theirsAsked,await read('B99999997'));
  assert.deepEqual(JSON.parse(theirsAsked).sameTaxId,[]);
  assert.equal(await kept(own),'B2');
  assert.deepEqual(await ask(theirs),[],'and the other way round');
});

test('its own venue, a demo, a practice venue that has not pressed, and a practice venue no longer connected are not listed',async()=>{
  await db.pool.query("UPDATE venues SET invoice_letters='A1',invoice_letters_tax_number=$2 WHERE id=$1",[own.venueId,taxId]);
  await venue('Not pressed','preparation');
  await disconnect(await venue('Gone','preparation',{letters:'B2'}));
  await venue('Demo','demo',{letters:'D4',by:await secondOrganisation()});
  assert.deepEqual(await ask(own),[]);
});

test('a live venue whose box was disconnected is still listed',async()=>{
  await disconnect(await venue('Bar A','live',{letters:'A1'}));
  assert.deepEqual(await ask(own),[{name:'Bar A',letters:'A1'}]);
});

test('a venue without a name is answered with null',async()=>{
  await venue(null,'live',{letters:'A1'});await venue('  ','live',{letters:'A1'});
  assert.deepEqual(await ask(own),[{name:null,letters:'A1'},{name:null,letters:'A1'}]);
});

test('a practice venue that pressed with none is listed',async()=>{
  const pressed=await venue('Pressed','preparation');
  assert.deepEqual(await ask(pressed,''),[]);
  assert.deepEqual(await ask(own),[{name:'Pressed',letters:''}]);
});

test('practice venues are matched by the tax ID sent with their letters',async()=>{
  const first=await venue('First','preparation',{taxNumber:'B99999997'}),second=await venue('Second','preparation',{taxNumber:'B88888886'});
  assert.deepEqual(await ask(first,'B2','B77777775'),[]);
  assert.deepEqual(await ask(second,'B2','b-7777 7775'),[{name:'First',letters:'B2'}]);
  assert.deepEqual([await kept(first),await kept(second)],['B2',null]);
});

test('letters sent for a new tax ID do not count for the old one',async()=>{
  assert.deepEqual(await ask(await venue('Moved','preparation'),'B2','B77777775'),[]);
  assert.deepEqual(await ask(own,'B2'),[]);assert.equal(await kept(own),'B2');
});

test('a live venue counts for the tax ID it sent when its business has none',async()=>{
  assert.deepEqual(await ask(await venue('Bar A','live',{taxNumber:null}),'B2'),[]);
  assert.deepEqual(await ask(own,'B2'),[{name:'Bar A',letters:'B2'}]);assert.equal(await kept(own),null);
});

test("a live venue that sent another tax ID still counts for its business's",async()=>{
  await ask(await venue('Bar A','live'),'B2','B77777775');
  assert.deepEqual(await ask(own,'B2'),[{name:'Bar A',letters:'B2'}]);assert.equal(await kept(own),null);
});

test('a venue that goes live with its practice business still counts for the tax ID it sent',async()=>{
  const moved=await venue('Moved','preparation',{taxNumber:'B99999997'});
  await ask(moved,'B2');await goLive(moved);
  assert.deepEqual(await ask(own,'B2'),[{name:'Moved',letters:'B2'}]);assert.equal(await kept(own),null);
});

test('a disabled owner gets nothing and keeps nothing',async()=>{
  await venue('Bar A','live',{letters:'A1'});
  await db.pool.query('UPDATE cloud_accounts SET disabled_at=clock_timestamp() WHERE id=$1',[owner.accountId]);
  assert.deepEqual(await ask(own,'B2'),[]);assert.equal(await kept(own),null);
});

test('an owner whose recovery covers another organisation gets nothing and keeps nothing',async()=>{
  const second=await secondOrganisation();await venue('Bar A','live',{letters:'A1',by:second});
  await db.pool.query('UPDATE cloud_accounts SET recovery_organisation_id=$2 WHERE id=$1',[owner.accountId,second.organisationId]);
  assert.deepEqual(await ask(own,'B2'),[]);assert.equal(await kept(own),null);
});

test("a venue handed to another account between any two statements is not answered with the new owner's name",async()=>{
  const stranger=await account(),second=await secondOrganisation(),moved=await venue('Before','live',{letters:'A1',by:second});
  const hand=(accountId:string,name:string)=>transaction(db.secondPool,async client=>{
    await client.query('UPDATE organisation_memberships SET account_id=$2 WHERE organisation_id=$1',[second.organisationId,accountId]);
    await client.query('UPDATE venues SET display_name=$2 WHERE id=$1',[moved.venueId,name]);
  });
  let statements=1;const answers=new Set<string>();
  for(let at=1;at<=statements;at++){
    await hand(owner.accountId,'Before');statements=0;
    const pool={connect:async()=>new Proxy(await db.pool.connect(),{get(client,key){
      if(key==='query')return async(sql:string,values?:unknown[])=>{
        if(++statements===at)await hand(stranger.accountId,'After');
        return client.query(sql,values);
      };
      const value=Reflect.get(client,key);return typeof value==='function'?value.bind(client):value;
    }})} as unknown as Pool;
    answers.add(JSON.stringify(await ask(own,undefined,taxId,new InstallationStore(pool,issuer,origin))));
  }
  assert.deepEqual([...answers].sort(),['[]','[{"name":"Before","letters":"A1"}]']);
});

test('an owner change that commits while the question waits is the one that counts',async()=>{
  const stranger=await account();
  await venue('Before','live',{letters:'A1',by:await secondOrganisation()});await venue('After','live',{letters:'C3',by:stranger});
  const [answer]=await whileHeld(async client=>{
    await client.query('SELECT 1 FROM organisations WHERE id=$1 FOR UPDATE',[own.organisationId]);
    await client.query('UPDATE organisation_memberships SET account_id=$2 WHERE organisation_id=$1',[own.organisationId,stranger.accountId]);
  },()=>[ask(own)],client=>client.query('COMMIT'));
  assert.deepEqual(answer,[{name:'After',letters:'C3'}]);
});

test('taken letters are not kept',async()=>{
  await venue('Bar A','live',{letters:''});await venue('Bar C','live',{letters:'C3'});
  for(const letters of ['','C3']){
    assert.equal((await ask(own,letters))?.length,2);assert.equal(await kept(own),null);
  }
  await ask(own,'B2');assert.equal(await kept(own),'B2');
  await ask(own,'C3');assert.equal(await kept(own),'B2');
  await ask(own,'D4');assert.equal(await kept(own),'D4');
});

test('a live venue counts for the letters it uses, even when another venue has them',async()=>{
  const live=await venue('Bar A','live',{letters:'A1'}),taker=await venue('Taker','preparation',{letters:'D4'});
  assert.deepEqual(await ask(live,'D4'),[{name:'Taker',letters:'D4'}]);
  assert.deepEqual(await ask(taker,'D4'),[{name:'Bar A',letters:'D4'}]);
  await disconnect(taker);
  assert.deepEqual(await ask(own,'D4'),[{name:'Bar A',letters:'D4'}]);assert.equal(await kept(own),null);
});

test('a repeated request does not bring earlier letters back',async()=>{
  const first=envelope(own,'configuration',question('B2'));
  await store.execute('configuration',first);await ask(own,'C3');
  assert.deepEqual((await store.execute('configuration',first)).sameTaxId,[]);
  assert.equal(await kept(own),'C3');
});

test('of two presses at once with the same letters, one is kept',async()=>{
  const second=await venue('Second','preparation');
  const answers=await whileHeld(
    client=>client.query('SELECT 1 FROM venues WHERE id=ANY($1) FOR UPDATE',[[own.venueId,second.venueId]]),
    ()=>[ask(own,'B2'),ask(second,'B2',taxId,other)]) as unknown[][];
  assert.deepEqual([await kept(own),await kept(second)].filter(letters=>letters!==null),['B2']);
  assert.deepEqual(answers.map(answer=>answer.length).sort(),[0,1]);
});

test('the question waits for its organisation and venue before it holds its own box',async()=>{
  const free=(table:string,id:string)=>(client:PoolClient)=>client.query(`SELECT 1 FROM ${table} WHERE id=$1 FOR UPDATE NOWAIT`,[id]);
  await whileHeld(free('organisations',own.organisationId),()=>[ask(own,'B2')],async client=>{
    await free('venues',own.venueId)(client);
    await free('legal_businesses',own.legalBusinessId)(client);
    await free('installations',own.installationId)(client);
  });
  await whileHeld(free('venues',own.venueId),()=>[ask(own,'C3')],free('installations',own.installationId));
  assert.equal(await kept(own),'C3');
});

test('a stopped box or wrong signature gets nothing and changes nothing',async()=>{
  await venue('Bar A','live',{letters:'A1'});
  const state=async()=>(await db.pool.query(`SELECT v.invoice_letters,i.last_contact_at,
    (SELECT count(*) FROM installation_operations) AS operations FROM venues v JOIN installations i ON i.venue_id=v.id WHERE v.id=$1`,[own.venueId])).rows;
  const initial=await state();
  await assert.rejects(store.execute('configuration',envelope(own,'configuration',question('B2'),newKey().key)),{code:'invalid_proof'});
  await assert.rejects(store.execute('configuration',envelope({...own,lease:undefined},'configuration',question('B2'))),{code:'invalid_proof'});
  for(const body of [question('b2'),question('ABCDEFG'),question('B-2'),question('B2',' - '),question('B2','B'.repeat(33)),question('B2',taxId+'\u0000'),question('B2',taxId+'\ud800'),
    question('B2').replace(':2,',': 2,'),'{"servicesVersion":2,"sameTaxId":null}','{"servicesVersion":2,"sameTaxId":{"letters":"B2"}}',
    `{"servicesVersion":2,"sameTaxId":{"taxId":"${taxId}","letters":null}}`,`{"servicesVersion":2,"sameTaxId":{"letters":"B2","taxId":"${taxId}"}}`])
    await assert.rejects(store.execute('configuration',envelope(own,'configuration',body)),{code:'invalid_proof'},body);
  assert.deepEqual(await state(),initial);
  await disconnect(own);
  await assert.rejects(ask(own,'B2'),{code:'revoked'});
  assert.deepEqual(await state(),initial);
});

test('going live keeps the letters',async()=>{
  await ask(own,'B2');
  await goLive(own);
  assert.deepEqual(await ask(await venue('Later','preparation')),[{name:'Own',letters:'B2'}]);
});
