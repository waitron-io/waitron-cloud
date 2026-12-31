import {translations} from '../src/locale.ts';
import {closeAccountSettings,openAccountMenu} from './open-account-menu.ts';
import {mockActionProof} from './action-proof-fixture.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startPortalFixture } from './fixtures.ts';
import {waitForInitialSession} from './portal-trace.ts';
test('passive reads do not renew; real activity is throttled and late activity cannot undo logout', async t => {
  const f = await startPortalFixture();
  try {
    const page = await f.browser.newPage(); page.setDefaultTimeout(3000);
    await page.clock.install({time: new Date('2030-01-01T12:00:00Z')});
    let entered!:()=>void; const activityEntered=new Promise<void>(resolve=>{entered=resolve;});
    let reads=0, activities=0; let release: (() => void) | undefined;
    await page.route('**/api/account/**', async route => {
      const proof=mockActionProof(route);if(proof)return proof;
      if(new URL(route.request().url()).pathname==='/api/account/owner-transfers')return route.fulfill({json:{organisations:[],offers:[]}});
      if (new URL(route.request().url()).pathname === '/api/account/businesses' && route.request().method() === 'GET') {
        return route.fulfill({json: {organisations: [], businesses: [], canStartOrganisation: false, countryCode: 'ES'}});
      }
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/authenticator')) { await route.fulfill({json:{active:false,version:0,recoveryCodesRemaining:0,available:false}}); return; }
      if (path.endsWith('/translation-consent')) { await route.fulfill({json:{consents:[]}}); return; }
      if (path.endsWith('/alerts')) { await route.fulfill({json:{enabled:false,locale:'en'}}); return; }
      if (path.endsWith('/installations')) { await route.fulfill({json:{installations:[]}}); return; }
      if (path.endsWith('/passkeys')) { await route.fulfill({json:{passkeys:[]}}); return; }
      if (path.endsWith('/sessions')) { await route.fulfill({json:{sessions:[{id:'12345678-1234-4234-8234-123456789abc',createdAt:'2030-01-01T11:00:00Z',lastUsedAt:'2030-01-01T12:00:00Z',expiresAt:'2030-01-01T12:30:00Z',current:true}]}}); return; }
      if (path.endsWith('/logout')) { await route.fulfill({status:204}); return; }
      // Request events precede handler work; delay the mock to exercise that gap.
      if (path.endsWith('/activity')) { await new Promise(resolve=>setTimeout(resolve,50)); activities++; await new Promise<void>(resolve => {release=resolve;entered();}); }
      else reads++;
      await route.fulfill({json:{accountId:'owner',expiresAt:'2030-01-01T12:30:00Z'}});
    });
    await waitForInitialSession(page,f.origin,details=>t.diagnostic(details));
    assert.equal(reads,1); assert.equal(activities,0);
    await Promise.all([page.waitForResponse('**/api/account/session'),page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))]);assert.equal(reads,2);
    await page.evaluate(()=>document.dispatchEvent(new KeyboardEvent('keydown',{key:'x',bubbles:true})));
    assert.equal(activities,0);
    await page.evaluate(()=>Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true}));
    await page.keyboard.press('Tab');assert.equal(activities,0);
    await page.evaluate(()=>Reflect.deleteProperty(document,'visibilityState'));
    await page.clock.runFor(61_000); assert.equal(activities,0);
    await Promise.all([activityEntered, page.keyboard.press('Tab')]);
    assert.equal(activities,1);
    await page.keyboard.press('Tab'); assert.equal(activities,1);
    await closeAccountSettings(page,translations.en);
    await openAccountMenu(page);await page.getByRole('button',{name:'Sign out',exact:true}).click();
    await page.getByRole('heading',{name:'Sign in',exact:true}).waitFor();
    release?.();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
    assert.ok(await page.getByRole('heading',{name:'Sign in',exact:true}).isVisible());
  } finally { await f.close(); }
});

test('expiry and visibility rechecks do not renew, and 401 fences a delayed activity response', async t => {
  const f=await startPortalFixture();
  try {
    const page=await f.browser.newPage();page.setDefaultTimeout(3000);await page.clock.install({time:new Date('2030-01-01T12:00:00Z')});
    let reads=0,activity=0;let release:(()=>void)|undefined;
    await page.route('**/api/account/**',async route=>{
      const proof=mockActionProof(route);if(proof)return proof;
      if(new URL(route.request().url()).pathname==='/api/account/owner-transfers')return route.fulfill({json:{organisations:[],offers:[]}});
      if (new URL(route.request().url()).pathname === '/api/account/businesses' && route.request().method() === 'GET') {
        return route.fulfill({json: {organisations: [], businesses: [], canStartOrganisation: false, countryCode: 'ES'}});
      }
      if(route.request().url().endsWith('/authenticator')) {await route.fulfill({json:{active:false,version:0,recoveryCodesRemaining:0,available:false}});return;}
      if(route.request().url().endsWith('/translation-consent')) {await route.fulfill({json:{consents:[]}});return;}
      if(route.request().url().endsWith('/alerts')) {await route.fulfill({json:{enabled:false,locale:'en'}});return;}
      if(route.request().url().endsWith('/installations')) {await route.fulfill({json:{installations:[]}});return;}
      if(route.request().url().endsWith('/passkeys')) {await route.fulfill({json:{passkeys:[]}});return;}
      if(route.request().url().endsWith('/sessions')) {await route.fulfill({json:{sessions:[{id:'12345678-1234-4234-8234-123456789abc',createdAt:'2030-01-01T11:00:00Z',lastUsedAt:'2030-01-01T12:00:00Z',expiresAt:'2030-01-01T12:30:00Z',current:true}]}});return;}
      if(route.request().url().endsWith('/activity')) {activity++;await new Promise<void>(resolve=>{release=resolve;});await route.fulfill({json:{accountId:'old',expiresAt:'2030-01-01T12:30:00Z'}});return;}
      reads++;await route.fulfill(reads===1?{json:{accountId:'old',expiresAt:'2030-01-01T12:00:10Z'}}:{status:401,json:{error:'unauthenticated'}});
    });
    await waitForInitialSession(page,f.origin,details=>t.diagnostic(details));
    await Promise.all([page.waitForRequest('**/session/activity'),page.keyboard.press('Tab')]);
    await page.clock.runFor(11_000);await page.getByRole('heading',{name:'Sign in',exact:true}).waitFor();
    assert.equal(reads,2);assert.equal(activity,1);release?.();
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
    await page.route('**/api/account/session',route=>route.fulfill({status:503,json:{error:'temporarily_unavailable'}}));
    await page.getByRole('link',{name:'Waitron Cloud',exact:true}).click();
    await page.getByText('We could not check your session.', {exact: true}).waitFor();
    assert.equal(await page.getByRole('navigation',{name:'Cloud account'}).count(),0);
  } finally {await f.close();}
});


test('initial signed-in miss reports real portal startup without accepting a signed-out screen',async t=>{
 const f=await startPortalFixture();
 try {
  const page=await f.browser.newPage();page.setDefaultTimeout(3000);
  await page.clock.install({time:new Date('2030-01-01T12:00:00Z')});
  await page.route('**/api/account/session',route=>route.fulfill({status:503,json:{error:'temporarily_unavailable'}}));
  const reports:string[]=[];
  await assert.rejects(waitForInitialSession(page,f.origin,details=>{reports.push(details);t.diagnostic(details);}),{name:'TimeoutError'});
  assert.equal(reports.length,1);
  const report=JSON.parse(reports[0]!);
  assert.equal(report.stage,'initial signed-in screen');
  assert.equal(report.snapshot.heading,'Your account');
  assert.match(report.snapshot.clock,/^2030-01-01T12:00:0/);
  assert.ok(report.browser.some((entry:{event:string,path:string,status:number})=>entry.event==='response'&&entry.path==='/api/account/session'&&entry.status===503));
  assert.equal(await page.getByRole('navigation',{name:'Cloud account'}).count(),0);
 } finally {await f.close();}
});
