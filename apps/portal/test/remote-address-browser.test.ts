import assert from 'node:assert/strict';
import {test} from 'node:test';
import {chromium} from 'playwright';
import {translations} from '../src/locale.ts';

const venueId='12345678-1234-4234-8234-123456789abc';
const installationId='12345678-1234-4234-8234-123456789def';
const remote='/account/remote-access/'+venueId;
const c=translations.en;

for(const entry of ['signed in','login','ordinary link','non-owner','check and cancel','verify','leave','email only','lost','taken','unsaved']){
  test('Public address from the box: '+entry,async t=>{
    const browser=await chromium.launch({headless:true});
    t.after(()=>browser.close());
    const page=await browser.newPage({locale:'en',viewport:{width:390,height:900}});
    page.setDefaultTimeout(3000);
    let signedIn=entry!=='login';
    const save=['verify','leave','email only','lost','taken','unsaved'].includes(entry);
    const check=save||entry==='check and cancel';
    const claims:unknown[]=[];
    let fresh=entry!=='leave'&&entry!=='verify'&&entry!=='email only';
    const checks:unknown[]=[];
    const assigned='v-123.es.waitron.io';
    const reads:unknown[]=[];
    await page.route('https://portal.test/**',route=>{
      const url=new URL(route.request().url());
      if(url.pathname===remote)return route.fulfill({path:'dist/index.html'});
      if(['/app.js','/app.css'].includes(url.pathname))return route.fulfill({path:'dist'+url.pathname});
      const endpoint=url.pathname.replace('/api/account','');
      if(endpoint==='/session'||endpoint==='/session/activity')return signedIn
        ?route.fulfill({json:{accountId:'owner',expiresAt:'2099-01-01T00:00:00Z'}})
        :route.fulfill({status:401,json:{error:'credentials_invalid'}});
      if(endpoint==='/login'){
        signedIn=true;
        return route.fulfill({json:{accountId:'owner'}});
      }
      if(endpoint==='/installations')return route.fulfill({json:{installations:[{
        venueId,installationId,organisationId:venueId,legalBusinessId:venueId,environment:'test',
        overview:{venueName:'Casa Ñandú & Cía.',organisationName:'Group',businessName:'Kitchen',countryCode:'ES',latestSnapshotAt:null,verifiedSnapshotAt:null},
        revision:1,revokedAt:null,lastContactAt:null,leaseExpiresAt:null,canRevoke:entry!=='non-owner',
        services:['continuous_backup','remote_access','retained_snapshots'].map(service=>({
          service,state:'unconfigured',health:'unknown',failure:null,observedAt:null
        }))
      }]}});
      if(endpoint==='/action-proof')return route.fulfill({json:{
        methods:entry==='email only'?['email']:['app','recovery'],freshUntil:fresh?'2099-01-01T00:00:00Z':null
      }});
      if(endpoint==='/action-proof/factor'){
        fresh=true;
        return route.fulfill({status:204});
      }
      if(endpoint==='/remote-access/claim-name'){
        claims.push(route.request().postDataJSON());
        if(entry==='taken')return route.fulfill({status:409,json:{error:'hostname_conflict'}});
        if(entry!=='verify')return route.abort();
      }
      if(endpoint==='/remote-access/check-name'){
        const body=route.request().postDataJSON();
        checks.push(body);
        if(body.label==='offline')return route.abort();
        return route.fulfill({json:{hostname:body.label+'.es.waitron.io',available:body.label!=='admin'}});
      }
      if(endpoint==='/remote-access/status'||endpoint==='/remote-access/claim-name'){
        if(entry==='lost'&&reads.length===1){reads.push(null);return route.abort();}
        const saved=claims.length>0&&entry!=='taken'&&entry!=='unsaved';
        reads.push(route.request().postDataJSON());
        return route.fulfill({json:{installationId,revision:1,revoked:false,names:check?{
          staff:{assigned:'staff-a.es.waitron.io',current:'staff-a.es.waitron.io'},public:{assigned,current:assigned}
        }:null,changeable:['public'],venueName:saved?{eligible:true,hostname:'casa-nandu-cia.es.waitron.io',state:'setting-up'}:{eligible:check},openedAddresses:[],
          service:{state:'unconfigured',health:'unknown',observedAt:null,validUntil:null}}});
      }
      return route.fulfill({status:503,json:{error:'unavailable'}});
    });
    await page.goto('https://portal.test'+remote+(entry==='ordinary link'?'':'#public-address'));
    if(entry==='login'){
      await page.locator('input[name=email]').fill('owner@example.com');
      await page.locator('input[name=password]').fill('Correct account password');
      await page.getByRole('button',{name:c.login,exact:true}).click();
    }
    await page.waitForLoadState('networkidle');
    assert.equal(new URL(page.url()).pathname,remote);
    const opens=check||entry==='login'||entry==='signed in';
    assert.deepEqual(reads,opens?[{installationId}]:[]);
    assert.equal(await page.locator('.remote-setup').count(),opens?1:0);
    const field=page.getByRole('textbox',{name:'Name for your address'});
    assert.equal(await field.count(),check?1:0);
    if(save){
      await field.press('Enter');
      await page.getByRole('button',{name:c.addressChoose}).click();
      const panel=page.locator('.remote-setup');
      if(entry==='email only'){
        await panel.getByRole('link',{name:c.accountSecurity}).waitFor();
        assert.equal(await page.getByText(c.actionProofEmail).count(),0);
        await panel.getByRole('button',{name:c.billingBackupCancel}).click();
        await field.waitFor();
        assert.deepEqual(claims,[]);
        return;
      }
      if(entry==='leave'){
        await panel.locator('.action-proof').waitFor();
        await page.evaluate(()=>{
          history.pushState(null,'','/account');
          window.dispatchEvent(new PopStateEvent('popstate'));
        });
        await page.locator('.remote-setup').waitFor({state:'hidden'});
        await page.locator('.action-proof wt-input[name=actionProofCode] input').fill('123456');
        await page.locator('.action-proof').getByRole('button',{name:c.factorTotp}).click();
        await page.getByText(c.actionProofReady,{exact:true}).waitFor();
        await page.waitForLoadState('networkidle');
        assert.deepEqual(claims,[]);
        return;
      }
      if(entry==='verify'){
        await panel.locator('wt-input[name=actionProofCode] input').fill('123456');
        assert.equal(await page.locator('.action-proof').count(),1);
        const cancel=panel.locator('.action-proof wt-button[slot=cancel]');
        assert.equal(await cancel.evaluate(el=>{
          const range=document.createRange();
          range.selectNodeContents(el);
          return range.getClientRects().length;
        }),1,'Cancel fits on one line');
        assert.deepEqual(claims,[]);
        await panel.getByRole('button',{name:c.factorTotp}).click();
      }
      if(entry==='lost'){
        await panel.getByText('Waitron Cloud did not answer. The address may already be yours.').waitFor();
        assert.equal(await panel.getByText(c.billingBackupCancel).count(),0);
        await panel.getByRole('button',{name:c.remoteCheckAgain}).click();
      }
      if(entry==='taken'||entry==='unsaved'){
        await panel.getByText(entry==='taken'?c.addressTaken:c.requestFailed).waitFor();
        assert.equal(await field.inputValue(),'casa-nandu-cia');
      }else{
        await panel.getByText('New links and QR codes will use it when it is ready.',{exact:true}).waitFor();
        assert.equal(await field.count(),0);
        await panel.getByText('casa-nandu-cia.es.waitron.io',{exact:true}).waitFor();
        assert.equal(await panel.getByRole('link',{name:'casa-nandu-cia.es.waitron.io'}).count(),0);
      }
      assert.deepEqual(claims,[{installationId,label:'casa-nandu-cia'}]);
    }else if(check){
      assert.equal(await field.inputValue(),'casa-nandu-cia');
      const button=page.getByRole('button',{name:'Check address'});
      await page.getByText('casa-nandu-cia.es.waitron.io',{exact:true}).waitFor();
      for(const value of ['','-bad','with.dot','ñ','end-']){
        await field.fill(value);
        assert.equal(await button.isDisabled(),true);
        assert.equal(await page.getByText(value+'.es.waitron.io',{exact:true}).count(),0);
      }
      await field.fill('ADMIN');
      await field.press('Enter');
      await page.getByText('This address is unavailable.').waitFor();
      await field.fill('offline');
      await button.click();
      await page.getByText(c.requestFailed).waitFor();
      await field.fill('New-NAME');
      assert.equal(await field.inputValue(),'new-name');
      await page.getByText('new-name.es.waitron.io',{exact:true}).waitFor();
      await button.click();
      const question=page.getByRole('heading',{name:'Choose new-name.es.waitron.io?'});
      await question.waitFor();
      assert.ok(await question.evaluate(el=>el.matches(':focus')));
      await page.getByText('You cannot change it later.').waitFor();
      await page.getByRole('button',{name:c.billingBackupCancel,exact:true}).click();
      assert.equal(await field.inputValue(),'new-name');
      assert.deepEqual(checks,['admin','offline','new-name'].map(label=>({installationId,label})));
    }
    if(opens)await page.getByRole('button',{name:c.remoteClose,exact:true}).click();
    assert.equal(await page.getByRole('button',{name:c.remoteSetup,exact:true}).count(),entry==='non-owner'?0:1);
  });
}
