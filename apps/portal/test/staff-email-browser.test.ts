import assert from 'node:assert/strict';
import {test} from 'node:test';
import {chromium,type Page} from 'playwright';
import {openAccountMenu} from './open-account-menu.ts';
import {loadPortalAssets,portalResponse} from '../../../packages/account-http/src/portal.ts';

const origin='https://portal.test',path='/account/staff-email';
const proof={payload:'fixture_payload',signature:'A'.repeat(86)};
const date=new Date(), at=(ms:number)=>new Date(+date+ms).toISOString();
const preview={venueName:'Café Sol',pilotEndsAt:at(600_000),proofExpiresAt:at(60_000),consentVersion:'local-v1',revision:4,revoked:true};
const {pilotEndsAt,...undated}=preview,livePreview={...undated,consentVersion:'live-v1'};
const liveWords=['Waitron Cloud sends this restaurant’s emails, unless it has its own mail server.',
 'I agree to Waitron Cloud sending this restaurant’s emails, including invoices and messages to guests.'];
const words={
 en:{title:'Email through Waitron Cloud',button:'Enable Cloud email',tick:liveWords[1]!,practiceTick:'I agree to use Cloud to send these emails from this box.',
  done:'Cloud email is on. Go back to System → Email on your box.',disabled:'Cloud email is not available.',
  owner:'This account does not own this restaurant, or its box is not connected to Waitron Cloud.',invalid:'This page is no longer valid.',
  failed:'Request unsuccessful, please try again.',uncertain:'We could not confirm the approval.'},
 es:{title:'Correo a través de Waitron Cloud',button:'Activar el correo en Cloud',
  tick:'Acepto que Waitron Cloud envíe los correos de este restaurante, incluidas las facturas y los mensajes a los clientes.',
  practiceTick:'Acepto usar Cloud para enviar estos correos desde este equipo.',
  done:'El correo en Cloud está activado. Vuelve a Sistema → Correo en tu servidor.',disabled:'El correo en Cloud no está disponible.',
  owner:'Esta cuenta no es la titular de este restaurante, o su servidor no está conectado a Waitron Cloud.',invalid:'Esta página ya no es válida.',
  failed:'No se ha podido completar la solicitud. Vuelve a intentarlo.',uncertain:'No hemos podido confirmar la aprobación.'},
} as const;

async function signIn(page:Page){
 await page.waitForURL(origin+'/login');
 await page.locator('input[name=email]').fill('owner@example.test');
 await page.locator('input[name=password]').fill('synthetic password');
 await page.getByRole('button',{name:'Sign in',exact:true}).click();
}

for(const scenario of ['approve','live','expired','pilot-ended','bad-date','sign-in','other-page','signed-out','session-changed','account-changed'] as const) test('staff email consent: '+scenario,async()=>{
 const assets=await loadPortalAssets(new URL('../dist',import.meta.url).pathname);
 const browser=await chromium.launch();
 try{
  const page=await browser.newPage({locale:'en',viewport:{width:390,height:900}});
  page.setDefaultTimeout(3000);
  await page.clock.install({time:date});
  if(scenario==='approve')await page.addInitScript(()=>{Reflect.deleteProperty(URLSearchParams.prototype,'size');});
  let signedIn=scenario!=='sign-in'&&scenario!=='other-page',accountId='owner',previews=0,approvals=0;
  await page.context().addCookies([{name:'__Host-cloud_csrf',value:'synthetic-csrf',url:origin,secure:true}]);
  await page.route(origin+'/**',async route=>{
   const req=route.request(), url=new URL(req.url());
   if(!url.pathname.startsWith('/api/')){
    const response=portalResponse(new Request(req.url()),assets);
    return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
   }
   if(['/api/account/session','/api/account/session/activity'].includes(url.pathname))
    return signedIn?route.fulfill({json:{accountId,expiresAt:at(3_600_000)}}):route.fulfill({status:401,json:{error:'session_required'}});
   if(url.pathname==='/api/account/login'){signedIn=true;return route.fulfill({json:{accountId:'owner'}});}
   if(url.pathname==='/api/account/logout'){signedIn=false;return route.fulfill({status:204});}
   if(url.pathname==='/api/account/staff-email/preview'){
    previews++;
    assert.equal(req.headers()['x-csrf-token'],'synthetic-csrf');
    assert.deepEqual(req.postDataJSON(),proof);
    return scenario==='pilot-ended'?route.fulfill({status:403,json:{error:'relay_disabled'}}):route.fulfill({json:scenario==='live'?livePreview:scenario==='bad-date'?{...preview,pilotEndsAt:null}:preview});
   }
   if(url.pathname==='/api/account/staff-email/approve'){
    approvals++;
    if(scenario==='session-changed')return req.headers()['x-csrf-token']==='synthetic-csrf'
      ?route.fulfill({status:403,json:{error:'forbidden'}}):route.fulfill({status:500,json:{error:'wrong_session'}});
    assert.deepEqual(req.postDataJSON(),{...proof,consent:true,consentVersion:scenario==='live'?'live-v1':'local-v1',expectedRevision:4,expectedRevoked:true});
    return route.fulfill({json:{id:'a11c2b43-7d13-44d1-ae83-8f968964f01b',revision:5,enabled:true,expiresAt:scenario==='live'?'9999-12-31T23:59:59.999Z':preview.pilotEndsAt}});
   }
   return route.fulfill({status:404,json:{error:'not_found'}});
  });
  const entry=await page.goto(origin+path+'#'+new URLSearchParams(proof));
  assert.equal(entry?.status(),200);
  if(scenario==='sign-in'){
   await signIn(page);
   await page.waitForURL(origin+path);
  }else if(scenario==='other-page'){
   await page.waitForURL(origin+'/login');
   await page.getByRole('link',{name:'Forgot your password?',exact:true}).click();
   await page.waitForURL(origin+'/forgot-password');
   await page.goBack();
   await signIn(page);
   await page.waitForURL(origin+'/account');
   await page.evaluate(()=>{history.go(-2);});
   await page.waitForURL(origin+path);
   // The session check is what would send a link that was still there.
   const checked=page.waitForResponse(origin+'/api/account/session');
   await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
   await checked;
   await page.evaluate(async()=>{await fetch('/api/account/session');});
  }else if(scenario==='signed-out'){
   await page.getByText('Café Sol',{exact:true}).waitFor();
   await openAccountMenu(page);
   await page.getByRole('button',{name:'Sign out',exact:true}).click();
   accountId='other-owner';
   await signIn(page);
   await page.waitForURL(origin+path);
  }
  const button=page.getByRole('button',{name:'Enable Cloud email',exact:true});
  if(scenario==='approve'||scenario==='live'||scenario==='sign-in'||scenario==='expired'||scenario==='session-changed'||scenario==='account-changed'){
   await page.getByText('Café Sol',{exact:true}).waitFor();
   assert.equal(page.url(),origin+path);
   assert.equal(await page.evaluate(()=>JSON.stringify(history.state)), 'null');
   assert.equal(await button.isDisabled(),true);
   if(scenario==='live'){
    for(const words of liveWords)assert.equal(await page.getByText(words,{exact:true}).count(),1,words);
    assert.equal(await page.locator('time').count(),0);
    assert.doesNotMatch(await page.locator('main').innerText(),/\btest\b|9999|staff invitations/i);
   }
   await page.getByRole('checkbox').check();
   if(scenario==='approve'){
    assert.equal(await page.getByRole('status').count(),1);
    await button.press('Enter');
    await page.getByRole('status').getByText(words.en.done,{exact:true}).waitFor();
   }else if(scenario==='live'||scenario==='sign-in'){
    await button.click();
    await page.getByRole('status').getByText(words.en.done,{exact:true}).waitFor();
   }else if(scenario==='session-changed'){
    await page.context().addCookies([{name:'__Host-cloud_csrf',value:'other-csrf',url:origin,secure:true}]);
    const refused=page.waitForResponse(reply=>reply.url().endsWith('/staff-email/approve'));
    await button.click();
    assert.equal((await refused).request().headers()['x-csrf-token'],'synthetic-csrf');
    await page.getByRole('alert').getByText(words.en.invalid,{exact:true}).waitFor();
   }else if(scenario==='account-changed'){
    accountId='other-owner';
    await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    await page.getByRole('alert').getByText(words.en.invalid,{exact:true}).waitFor();
    assert.equal(previews,1);
    assert.equal(await page.getByText('Café Sol',{exact:true}).count(),0);
   }else{
    await page.clock.fastForward(61_000);
    await page.getByRole('alert').getByText(words.en.invalid,{exact:true}).waitFor();
    assert.equal(await button.isDisabled(),true);
    assert.equal(await page.locator('wt-form-actions:has(#submit)').getByRole('alert').count(),1);
   }
  }else if(scenario==='pilot-ended')await page.getByRole('alert').getByText(words.en.disabled,{exact:true}).waitFor();
  else await page.getByRole('alert').getByText(scenario==='bad-date'?words.en.failed:words.en.invalid,{exact:true}).waitFor();
  assert.equal(previews,scenario==='other-page'?0:1);
  assert.equal(approvals,scenario==='approve'||scenario==='live'||scenario==='sign-in'||scenario==='session-changed'?1:0);
 }finally{await browser.close();}
});

type Reply={status:number;error:string}|'dropped'|undefined;
for(const locale of ['en','es'] as const) test('staff email words and refusals: '+locale,async()=>{
 const w=words[locale],assets=await loadPortalAssets(new URL('../dist',import.meta.url).pathname);
 const browser=await chromium.launch();
 const open=async(view:object,{previewReply,approveReply}:{previewReply?:Reply;approveReply?:Reply}={})=>{
  const page=await browser.newPage({locale,viewport:{width:390,height:900}}),account={id:'owner'};
  page.setDefaultTimeout(3000);
  await page.context().addCookies([{name:'__Host-cloud_csrf',value:'synthetic-csrf',url:origin,secure:true}]);
  await page.route(origin+'/**',async route=>{
   const url=new URL(route.request().url());
   if(!url.pathname.startsWith('/api/')){
    const response=portalResponse(new Request(url),assets);
    return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
   }
   if(url.pathname.startsWith('/api/account/session'))return route.fulfill({json:{accountId:account.id,expiresAt:new Date(Date.now()+3_600_000).toISOString()}});
   const approving=url.pathname.endsWith('/staff-email/approve'),reply=approving?approveReply:previewReply;
   if(reply==='dropped')return route.abort();
   if(reply)return route.fulfill({status:reply.status,json:{error:reply.error}});
   return route.fulfill({json:approving?{enabled:true}:{...view,proofExpiresAt:new Date(Date.now()+60_000).toISOString()}});
  });
  await page.goto(origin+path+'#'+new URLSearchParams(proof));
  return {page,account};
 };
 const refused=async(page:Awaited<ReturnType<typeof open>>['page'],sentence:string,name:string)=>{
  await page.getByRole('alert').getByText(sentence,{exact:true}).waitFor();
  assert.equal(await page.getByRole('alert').count(),1,name);
  assert.equal(await page.locator('.form-message[data-error]').count(),1,name);
  assert.equal(await page.getByRole('status').innerText(),'',name);
 };
 try{
  for(const [view,tick] of [[livePreview,w.tick],[{...preview,pilotEndsAt:new Date(Date.now()+600_000).toISOString()},w.practiceTick]] as const){
   const {page,account}=await open(view);
   await page.getByRole('heading',{level:1,name:w.title,exact:true}).waitFor();
   const box=page.getByRole('checkbox',{name:tick,exact:true});
   await box.waitFor();
   // The words keep their own column beside the box when they wrap.
   assert.equal(await box.evaluate(input=>{
    const range=document.createRange();range.selectNodeContents(input.parentElement!);range.setStartAfter(input);
    const edge=input.getBoundingClientRect().right;return [...range.getClientRects()].every(line=>line.left>=edge);
   }),true);
   await box.check();
   await page.getByRole('button',{name:w.button,exact:true}).click();
   await page.getByRole('status').getByText(w.done,{exact:true}).waitFor();
   assert.equal(await page.getByRole('heading',{level:2,name:'Café Sol',exact:true}).count(),1);
   assert.equal(await page.getByRole('alert').count(),0);
   assert.equal(await page.getByRole('checkbox').count(),0);
   account.id='other-owner';
   await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
   await refused(page,w.invalid,'another account after approval');
   assert.equal(await page.getByText('Café Sol',{exact:true}).count(),0);
   await page.close();
  }
  const codes=[[403,'relay_disabled',w.disabled],[403,'grant_unavailable',w.owner],[403,'forbidden',w.invalid],
   [403,'origin_unverified',w.invalid],[400,'invalid_input',w.invalid],[409,'grant_conflict',w.invalid]] as const;
  for(const stage of ['previewReply','approveReply'] as const){
   const other=stage==='previewReply'?w.failed:w.uncertain;
   const cases:[Reply,string][]=[...codes.map(([status,error,sentence]):[Reply,string]=>[{status,error},sentence]),
    [{status:503,error:'something_new'},other],['dropped',other]];
   for(const [reply,sentence] of cases){
    const name=stage+' '+JSON.stringify(reply),{page}=await open(livePreview,{[stage]:reply});
    if(stage==='approveReply'){
     await page.getByRole('checkbox').check();
     await page.getByRole('button',{name:w.button,exact:true}).click();
    }
    await refused(page,sentence,name);
    assert.equal(await page.getByRole('button',{name:w.button,exact:true}).count(),0,name);
    await page.close();
   }
  }
 }finally{await browser.close();}
});
