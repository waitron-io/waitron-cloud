import assert from 'node:assert/strict';
import {test} from 'node:test';
import {chromium} from 'playwright';
import {loadPortalAssets,portalResponse} from '../../../packages/account-http/src/portal.ts';

const origin='https://portal.test',path='/account/staff-email';
const proof={payload:'fixture_payload',signature:'A'.repeat(86)};
const date=new Date(), at=(ms:number)=>new Date(+date+ms).toISOString();
const preview={venueName:'Café Sol',pilotEndsAt:at(600_000),proofExpiresAt:at(60_000),consentVersion:'local-v1',revision:4,revoked:true};
const {pilotEndsAt,...undated}=preview,livePreview={...undated,consentVersion:'live-v1'};
const liveWords=['Waitron Cloud sends this restaurant’s emails, unless it has its own mail server. Cloud’s emails are in Spanish or English.',
 'I agree that Waitron Cloud sends this restaurant’s emails.'];

for(const scenario of ['approve','live','expired','pilot-ended','bad-date','sign-in','session-changed','account-changed'] as const) test('staff email consent: '+scenario,async()=>{
 const assets=await loadPortalAssets(new URL('../dist',import.meta.url).pathname);
 const browser=await chromium.launch();
 try{
  const page=await browser.newPage({locale:'en',viewport:{width:390,height:900}});
  page.setDefaultTimeout(3000);
  await page.clock.install({time:date});
  if(scenario==='approve')await page.addInitScript(()=>{Reflect.deleteProperty(URLSearchParams.prototype,'size');});
  let signedIn=scenario!=='sign-in',accountId='owner',previews=0,approvals=0;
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
   await page.waitForURL(origin+'/login');
   await page.locator('input[name=email]').fill('owner@example.test');
   await page.locator('input[name=password]').fill('synthetic password');
   await page.getByRole('button',{name:'Sign in',exact:true}).click();
   await page.waitForURL(origin+path);
   assert.equal(previews,0);
  }
  const button=page.getByRole('button',{name:scenario==='live'?'Send emails with Waitron Cloud':'Enable Cloud staff email',exact:true});
  if(scenario==='approve'||scenario==='live'||scenario==='expired'||scenario==='session-changed'||scenario==='account-changed'){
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
    await page.getByRole('status').filter({hasText:'Cloud staff email is on'}).waitFor();
   }else if(scenario==='live'){
    await button.click();
    await page.getByRole('status').getByText('Waitron Cloud now sends this restaurant’s emails.',{exact:true}).waitFor();
   }else if(scenario==='session-changed'){
    await page.context().addCookies([{name:'__Host-cloud_csrf',value:'other-csrf',url:origin,secure:true}]);
    const refused=page.waitForResponse(reply=>reply.url().endsWith('/staff-email/approve'));
    await button.click();
    assert.equal((await refused).request().headers()['x-csrf-token'],'synthetic-csrf');
    await page.getByRole('status').filter({hasText:'Sign in as the venue owner'}).waitFor();
   }else if(scenario==='account-changed'){
    accountId='other-owner';
    await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    await page.getByRole('status').filter({hasText:'Open this page again from your box'}).waitFor();
    assert.equal(previews,1);
    assert.equal(await page.getByText('Café Sol',{exact:true}).count(),0);
   }else{
    await page.clock.fastForward(61_000);
    await page.getByRole('status').filter({hasText:'Open this page again from your box'}).waitFor();
    assert.equal(await button.isDisabled(),true);
   }
  }else if(scenario==='pilot-ended')await page.getByText(/Set up your mail server on the box/).waitFor();
  else await page.getByText(/Open this page again from your box/).waitFor();
  assert.equal(approvals,scenario==='approve'||scenario==='live'||scenario==='session-changed'?1:0);
 }finally{await browser.close();}
});
