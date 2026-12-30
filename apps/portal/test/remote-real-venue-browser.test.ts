import assert from 'node:assert/strict';
import {mkdir,readFile} from 'node:fs/promises';
import {test} from 'node:test';
import axe from 'axe-core';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {translations} from '../src/locale.ts';

const bundle=await build({stdin:{contents:`
 import {applyTokens} from '@waitron-io/ui-core/tokens';
 import {PortalApp} from './src/app.ts';
 applyTokens(document.body);
 window.app=new PortalApp(document.querySelector('#portal'));
`,resolveDir:new URL('..',import.meta.url).pathname},bundle:true,write:false,format:'iife',target:'es2023'});
const styles=await readFile(new URL('../src/styles.css',import.meta.url),'utf8');
const id='12345678-1234-4234-8234-123456789abc';
const reasons={
 noAnswer:['The box did not answer.','El servidor no ha respondido.'],
 answerError:['The box answered with an error.','El servidor ha respondido con un error.'],
 guests:['Waitron Cloud could not open the guest address.','Waitron Cloud no ha podido abrir la dirección para clientes.'],
 staff:['Waitron Cloud could not open the staff address.','Waitron Cloud no ha podido abrir la dirección del personal.'],
} as const;

async function portal(locale:'en'|'es',width=390,theme:'light'|'dark'='light'){
 const browser=await chromium.launch({headless:true});
 const page=await browser.newPage({locale,colorScheme:theme,viewport:{width,height:900}});page.setDefaultTimeout(4000);
 const now=new Date().toISOString();
 const dns:unknown[]=[];
 const installation:Record<string,any>={installationId:id,venueId:id,organisationId:id,legalBusinessId:id,environment:'production',revision:1,
  revokedAt:null,lastContactAt:now,leaseExpiresAt:'2099-01-01T00:00:00Z',canRevoke:true,
  overview:{venueName:'Alba',organisationName:'Alba',businessName:'Alba SL',countryCode:'ES',latestSnapshotAt:null,verifiedSnapshotAt:null},
  monitoring:{enabled:false,fresh:false,checkedAt:null,incidents:[],remoteChecks:null},
  services:['continuous_backup','remote_access','retained_snapshots'].map(service=>({service,state:'ready',health:'healthy',failure:null,observedAt:now}))};
 const view:Record<string,any>={installationId:id,revision:1,revoked:false,changeable:['public'],
  names:{staff:{assigned:'staff.venue.example',current:'staff.venue.example',recordMoved:false},public:{assigned:'venue.example',current:'venue.example',recordMoved:false}},
  service:{state:'ready',health:'unknown',observedAt:now,validUntil:null}};
 await page.route('https://portal.test/**',route=>{
  const path=new URL(route.request().url()).pathname;
  if(!path.startsWith('/api/account/'))return route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="portal" class="portal"></div>'});
  const endpoint=path.slice('/api/account'.length);
  if(endpoint==='/session'||endpoint==='/session/activity')return route.fulfill({json:{accountId:'owner',expiresAt:'2099-01-01T00:00:00Z'}});
  if(endpoint==='/installations')return route.fulfill({json:{installations:[installation]}});
  if(endpoint==='/remote-access/status')return route.fulfill({json:view});
  if(endpoint==='/remote-access/dns'){
   const body=route.request().postDataJSON();dns.push(body);
   return route.fulfill({json:{...body,records:[{type:'CNAME',name:body.hostname,value:view.names[body.kind].assigned}]}});
  }
  return route.fulfill({status:503,json:{error:'unavailable'}});
 });
 const load=async(path:string)=>{
  await page.goto('https://portal.test/account/venues/'+id+path);await page.addStyleTag({content:styles});await page.addScriptTag({content:bundle.outputFiles[0]!.text});
 };
 /** The state word and its reason, after checking that the venue's own row says the same word. */
 const says=async()=>{
  await load('');
  const row=await page.locator('main a.venue-fact[href$="/remote-access"] .fact-value').innerText();
  await load('/remote-access');
  await page.locator('.remote-setup dl').first().waitFor();
  const [word,...rest]=await page.locator('.remote-setup > [role=status] > p').allInnerTexts();
  assert.equal(word,row.trim(),'the page and the venue row use the same word');
  return [word,...rest];
 };
 return {browser,page,installation,view,dns,load,says,remote:installation.services[1]};
}

for(const locale of ['en','es'] as const)for(const theme of ['light','dark'] as const)for(const width of [390,1280])
 test(`${locale} ${theme} ${width}: a real venue shows only the guest address, and why it is not working`,async()=>{
  const {browser,page,installation,says}=await portal(locale,width,theme);
  try{
   const language=locale==='en'?0:1,c=translations[locale],panel=page.locator('.remote-setup');
   assert.deepEqual(await says(),[locale==='en'?'Working':'Funcionando']);
   installation.overview.remoteTrouble=true;
   assert.deepEqual(await says(),[locale==='en'?'Not working':'No funciona',reasons.guests[language]]);
   await panel.getByRole('heading',{name:locale==='en'?'Guests':'Clientes',exact:true}).waitFor();
   assert.equal(await panel.getByRole('heading',{name:c.remoteStaff,exact:true}).count(),0);
   assert.doesNotMatch(await panel.innerText(),/staff\.venue\.example/);
   assert.equal(await panel.getByText(c.remoteLan,{exact:true}).count(),0);
   assert.equal(await panel.getByText(c.remotePrivacy).count(),0);
   assert.deepEqual(await panel.locator('dt').allInnerTexts(),locale==='en'?['Address in use','Waitron address']:['Dirección en uso','Dirección de Waitron']);
   const field=panel.getByRole('textbox',{name:locale==='en'?'Address on your domain':'Dirección en tu dominio',exact:true});
   const example=panel.getByText(locale==='en'?'For example menu.your-cafe.es, not your-cafe.es.':'Por ejemplo carta.tu-cafe.es, no tu-cafe.es.',{exact:true});
   const readable=async()=>((await example.boundingBox())?.height??0)>10;
   assert.equal(await readable(),true,'the example is there to read, not only for a screen reader');
   await field.fill('https://menu.cafe.example/');await field.press('Enter');
   await panel.getByText(c.remoteInvalid,{exact:true}).waitFor();
   assert.equal(await readable(),true,'the example stays beside a refused address');
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   await page.evaluate(axe.source);
   assert.deepEqual(await page.evaluate(async()=>(await window.axe.run('.remote-setup')).violations.map(v=>v.id)),[]);
   const receipts=process.env.REMOTE_REAL_RECEIPT_DIR;
   if(receipts){await mkdir(receipts,{recursive:true});await page.screenshot({path:`${receipts}/${locale}-${theme}-${width}.png`,fullPage:true});}
  }finally{await browser.close();}
 });

test('a real venue: what the gateway last saw comes before the guest address, and a moved record stands alone',async()=>{
 const {browser,page,installation,view,says}=await portal('en');
 try{
  installation.overview.remoteTrouble=true;
  const forward=(category:string)=>({category,observedAt:new Date(Date.now()-1000).toISOString(),expiresAt:new Date(Date.now()+60000).toISOString()});
  view.publicForward=forward('upstream_transport');assert.deepEqual(await says(),['Not working',reasons.noAnswer[0]]);
  view.publicForward=forward('upstream_non_200');assert.deepEqual(await says(),['Not working',reasons.answerError[0]]);
  view.publicForward=forward('forward_internal');assert.deepEqual(await says(),['Not working',reasons.guests[0]],'our own error is not the reason, and the known one still shows');
  view.publicForward=forward('upstream_timeout');
  view.names.public={assigned:'venue.example',current:'menu.cafe.example',recordMoved:true};
  assert.deepEqual(await says(),['Not working']);
  await page.getByText('menu.cafe.example no longer points to Waitron Cloud. Its record must point to venue.example.',{exact:true}).waitFor();
 }finally{await browser.close();}
});

test('a real venue that is not in trouble gives no reason, whatever the last forward was',async()=>{
 const {browser,installation,view,remote,says}=await portal('en');
 try{
  view.publicForward={category:'upstream_timeout',observedAt:new Date(Date.now()-1000).toISOString(),expiresAt:new Date(Date.now()+60000).toISOString()};
  assert.deepEqual(await says(),['Working']);
  Object.assign(remote,{state:'provisioning'});assert.deepEqual(await says(),['Setting up']);
  installation.overview.guestMenuOff=true;assert.deepEqual(await says(),['Guest menu off']);
  delete installation.overview.guestMenuOff;installation.menuBlockedByWaitron=true;assert.deepEqual(await says(),['Blocked by Waitron']);
 }finally{await browser.close();}
});

test('a real venue changes only its guest address, also when the server names no limit',async()=>{
 const {browser,page,view,dns,load}=await portal('en');
 try{
  delete view.changeable;
  await load('/remote-access');
  const panel=page.locator('.remote-setup'),field=panel.getByRole('textbox',{name:'Address on your domain',exact:true});
  await field.waitFor();
  assert.equal(await panel.locator('#remote-kind').count(),0);
  assert.equal(await field.inputValue(),'venue.example');
  await field.fill('menu.cafe.example');await field.press('Enter');
  await panel.getByRole('group',{name:'Confirm the new address',exact:true}).waitFor();
  assert.deepEqual(dns,[{installationId:id,kind:'public',hostname:'menu.cafe.example'}]);
 }finally{await browser.close();}
});

test('a test venue keeps both addresses, and names the one that failed',async()=>{
 const {browser,page,installation,view,says}=await portal('en');
 try{
  const now=new Date().toISOString(),check=(status:string)=>({status,checkedAt:now,certificateNotAfter:null});
  delete view.changeable;
  installation.environment='test';
  installation.monitoring={enabled:true,fresh:true,checkedAt:now,incidents:[],remoteChecks:{public:check('healthy'),staff:check('failed')}};
  assert.deepEqual(await says(),['Not working',reasons.staff[0]]);
  assert.deepEqual(await page.locator('.remote-setup h2[id^=remote-name-]').allInnerTexts(),['Staff','Guests']);
  installation.monitoring.remoteChecks.public=check('failed');
  assert.deepEqual(await says(),['Not working',reasons.guests[0]]);
  view.names.staff={assigned:'staff.venue.example',current:'staff.cafe.example',recordMoved:true};
  installation.monitoring.incidents=[{kind:'staff_record_moved',openedAt:now,changedAt:now}];
  assert.deepEqual(await says(),['Not working'],'a moved record is the only reason');
 }finally{await browser.close();}
});
