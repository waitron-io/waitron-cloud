import assert from 'node:assert/strict';
import {test} from 'node:test';
import {chromium} from 'playwright';
import {translations} from '../src/locale.ts';

const venueId='12345678-1234-4234-8234-123456789abc';
const installationId='12345678-1234-4234-8234-123456789def';
const remote='/account/remote-access/'+venueId;
const c=translations.en;

for(const entry of ['signed in','login','ordinary link','non-owner','check and cancel']){
  test('Public address from the box: '+entry,async t=>{
    const browser=await chromium.launch({headless:true});
    t.after(()=>browser.close());
    const page=await browser.newPage({locale:'en'});
    page.setDefaultTimeout(3000);
    let signedIn=entry!=='login';
    const check=entry==='check and cancel';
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
      if(endpoint==='/remote-access/check-name'){
        const body=route.request().postDataJSON();
        checks.push(body);
        if(body.label==='offline')return route.abort();
        return route.fulfill({json:{hostname:body.label+'.es.waitron.io',available:body.label!=='admin'}});
      }
      if(endpoint==='/remote-access/status'){
        reads.push(route.request().postDataJSON());
        return route.fulfill({json:{installationId,revision:1,revoked:false,names:check?{
          staff:{assigned:'staff-a.es.waitron.io',current:'staff-a.es.waitron.io'},public:{assigned,current:assigned}
        }:null,changeable:['public'],venueName:{eligible:check},openedAddresses:[],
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
    if(check){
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
