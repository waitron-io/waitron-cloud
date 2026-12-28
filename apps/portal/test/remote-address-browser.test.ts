import assert from 'node:assert/strict';
import {test} from 'node:test';
import {chromium} from 'playwright';
import {translations} from '../src/locale.ts';

const venueId='12345678-1234-4234-8234-123456789abc';
const installationId='12345678-1234-4234-8234-123456789def';
const remote='/account/remote-access/'+venueId;
const c=translations.en;

for(const entry of ['signed in','login','ordinary link','non-owner']){
  test('Public address from the box: '+entry,async t=>{
    const browser=await chromium.launch({headless:true});
    t.after(()=>browser.close());
    const page=await browser.newPage({locale:'en'});
    page.setDefaultTimeout(3000);
    let signedIn=entry!=='login';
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
        revision:1,revokedAt:null,lastContactAt:null,leaseExpiresAt:null,canRevoke:entry!=='non-owner',
        services:['continuous_backup','remote_access','retained_snapshots'].map(service=>({
          service,state:'unconfigured',health:'unknown',failure:null,observedAt:null
        }))
      }]}});
      if(endpoint==='/remote-access/status'){
        reads.push(route.request().postDataJSON());
        return route.fulfill({json:{installationId,revision:1,revoked:false,names:null,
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
    const opens=entry==='login'||entry==='signed in';
    assert.deepEqual(reads,opens?[{installationId}]:[]);
    assert.equal(await page.locator('.remote-setup').count(),opens?1:0);
    if(opens)await page.getByRole('button',{name:c.remoteClose,exact:true}).click();
    assert.equal(await page.getByRole('button',{name:c.remoteSetup,exact:true}).count(),entry==='non-owner'?0:1);
  });
}
