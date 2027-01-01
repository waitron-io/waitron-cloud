import {layoutPair} from './layout.ts';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {chromium} from 'playwright';
import {translations} from '../src/locale.ts';

const venueId='12345678-1234-4234-8234-123456789abc';
const installationId='12345678-1234-4234-8234-123456789def';
const remote='/account/venues/'+venueId+'/remote-access';
const emailPage='/account/venues/'+venueId+'/email';
const c=translations.en;

for(const entry of ['expired save','plan ended','email permission','ineligible during claim','late verification','domain conflict','limited check','limited choice','slow mail','passkey','no passkey support','co-owner','cursor','invalid name','taken name','change action','open','blocked','domain','domain pending','domain without choice','signed in','login','login after the logo','ordinary link','non-owner','check and cancel','verify','leave','email only','lost','taken','unsaved']){
  test('Public address from the box: '+entry,async t=>{
    const browser=await chromium.launch({headless:true});
    t.after(()=>browser.close());
    const page=await browser.newPage({locale:'en',viewport:{width:390,height:900}});
    page.setDefaultTimeout(3000);
    const errors:Error[]=[];page.on('pageerror',error=>errors.push(error));
    const login=entry.startsWith('login');
    let signedIn=!login;
    const passkey=entry==='passkey'||entry==='no passkey support';
    const save=passkey||['ineligible during claim','verify','leave','email only','lost','taken','unsaved'].includes(entry);
    const domain=entry.startsWith('domain');
    const chosen='casa-nandu-cia.es.waitron.io';
    const own='a'.repeat(49)+'.example';
    const details=domain||entry==='open'||entry==='blocked';
    const applies:unknown[]=[];
    const withReply=entry==='expired save'||entry==='plan ended'||entry==='email permission'||entry.startsWith('limited')||entry==='late verification';
    const check=withReply||['slow mail','change action','co-owner','cursor','invalid name','taken name'].includes(entry)||details||save||entry==='check and cancel';
    const claims:unknown[]=[];
    let fresh=!passkey&&entry!=='change action'&&entry!=='leave'&&entry!=='verify'&&entry!=='email only';
    const checks:unknown[]=[];
    const assigned='v-123.es.waitron.io';
    const reads:unknown[]=[];
    let mailChecks=0;
    let releaseRead!:()=>void;
    const pendingRead=new Promise<void>(resolve=>{releaseRead=resolve;});
    await page.route('https://portal.test/**',async route=>{
      const url=new URL(route.request().url());
      if(url.pathname===remote||url.pathname===emailPage)return route.fulfill({path:'dist/index.html'});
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
        overview:{venueName:'Casa Ñandú & Cía.',organisationName:'Group',businessName:'Kitchen',countryCode:'ES',latestSnapshotAt:null,verifiedSnapshotAt:null,...(entry==='verify'&&{remoteTrouble:true})},
        revision:1,revokedAt:null,lastContactAt:null,leaseExpiresAt:null,canRevoke:entry!=='non-owner',
        services:['continuous_backup','remote_access','retained_snapshots'].map(service=>({
          service,state:'unconfigured',health:'unknown',failure:null,observedAt:null
        }))
      }]}});
      if(endpoint==='/action-proof/passkey/options')return route.fulfill({json:{ceremonyId:venueId,options:{challenge:'YWJj',rpId:'portal.test',userVerification:'required'}}});
      if(endpoint==='/action-proof')return route.fulfill({json:{
        methods:passkey?['passkey']:entry==='email only'?['email']:['app','recovery'],freshUntil:fresh?'2099-01-01T00:00:00Z':null
      }});
      if(endpoint==='/action-proof/factor'||endpoint==='/action-proof/passkey/verify'){
        fresh=true;
        return route.fulfill({status:204});
      }
      if(endpoint==='/remote-access/claim-name'){
        claims.push(route.request().postDataJSON());
        if(entry==='ineligible during claim')return route.fulfill({status:403,json:{error:'forbidden'}});
        if(entry==='taken')return route.fulfill({status:409,json:{error:'hostname_conflict'}});
        if(entry!=='verify'&&entry!=='passkey')return route.abort();
      }
      if(endpoint==='/remote-access/check-name'){
        const body=route.request().postDataJSON();
        checks.push(body);
        if(body.label==='offline')return route.abort();
        return route.fulfill({json:{hostname:body.label+'.es.waitron.io',available:entry!=='co-owner'&&body.label!=='admin'}});
      }
      const alias={type:'CNAME',name:'mail.example.org',value:'cloud.example.org'};
      if(endpoint==='/venue-email/check-dns'){mailChecks++;if(entry==='slow mail')await pendingRead;}
      if(endpoint==='/venue-email/check-dns')return route.fulfill({json:{replyTo:null,domain:{address:'owner@example.org',records:[{...alias,status:'verified'}]}}});
      if(endpoint==='/remote-access/apply')applies.push(route.request().postDataJSON());
      if(endpoint==='/remote-access/apply'||endpoint==='/remote-access/status'||endpoint==='/remote-access/claim-name'){
        if(entry==='lost'&&reads.length===1){reads.push(null);return route.abort();}
        const current=(domain||entry==='change action')&&!applies.length?own:assigned;
        const state=entry==='blocked'?'blocked':entry==='domain pending'?'setting-up':'open';
        const saved=entry==='co-owner'&&checks.length>0||claims.length>0&&entry!=='taken'&&entry!=='unsaved';
        reads.push(route.request().postDataJSON());
        return route.fulfill({json:{installationId,revision:1,revoked:false,
          ...(entry==='verify'&&!saved&&{publicForward:{category:'upstream_timeout',observedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+60000).toISOString()}}),
          ...((withReply||entry==='verify'||entry==='slow mail')&&{venueEmail:{replyTo:null,domain:{address:'owner@example.org',records:[alias]}}}),
          names:check?{
          staff:{assigned:'staff-a.es.waitron.io',current:'staff-a.es.waitron.io'},public:{assigned,current}
        }:null,changeable:['public'],venueName:details&&entry!=='domain without choice'
          ?{eligible:true,hostname:chosen,state,...(state==='blocked'&&{reason:'Name registered to someone else.',disabledAt:'2026-12-20T14:00:00Z',contactEmail:'help@example.com'})}
          :saved?{eligible:true,hostname:'casa-nandu-cia.es.waitron.io',state:'setting-up'}:{eligible:check},openedAddresses:details?[...(current===own?[own]:[]),...(entry!=='open'?[assigned]:[]),
            ...(state==='open'&&entry!=='domain without choice'?[chosen]:[])]:[],
          service:{state:'unconfigured',health:'unknown',observedAt:null,validUntil:null}}});
      }
      return route.fulfill({status:503,json:{error:'unavailable'}});
    });
    if(passkey)await page.addInitScript(supported=>{
      Object.defineProperty(PublicKeyCredential,'getClientCapabilities',{value:async()=>({
        passkeyPlatformAuthenticator:supported,userVerifyingPlatformAuthenticator:supported,hybridTransport:supported,conditionalGet:false
      })});
      const bytes=new Uint8Array([1,2,3]).buffer;
      navigator.credentials.get=async()=>({id:'AQID',rawId:bytes,type:'public-key',getClientExtensionResults:()=>({}),
        response:{clientDataJSON:bytes,authenticatorData:bytes,signature:bytes}} as unknown as Credential);
    },entry==='passkey');
    const navigate=(path:string)=>page.evaluate(next=>{
      history.pushState(null,'',next);
      window.dispatchEvent(new PopStateEvent('popstate'));
    },path);
    const reply=page.locator('#venue-email-reply input');
    const fromEmail=entry.startsWith('limited')||entry==='slow mail';
    const checkingMail=entry==='slow mail'?page.waitForRequest('**/venue-email/check-dns'):undefined;
    await page.goto('https://portal.test'+(fromEmail?emailPage:remote+(entry==='ordinary link'?'':'#public-address')));
    if(fromEmail){
      await reply.waitFor();
      assert.ok(await page.getByRole('heading',{level:3}).count()>0);
      if(checkingMail)await checkingMail;
      else{
        await reply.fill('office@example.test');
        await reply.press('Enter');
        await page.getByText(c.venueEmailFailed,{exact:true}).waitFor();
      }
      await navigate(remote);
    }
    if(login){
      if(entry==='login after the logo'){
        await page.waitForURL('https://portal.test/login');
        await page.locator('header .brand').click();
        await page.waitForURL('https://portal.test/login');
      }
      await page.locator('input[name=email]').fill('owner@example.com');
      await page.locator('input[name=password]').fill('Correct account password');
      await page.getByRole('button',{name:c.login,exact:true}).click();
    }
    const opener=page.locator('.remote-setup').getByRole('button',{name:'Choose name',exact:true});
    const dialog=page.locator('wt-modal.action-window');
    if(entry==='slow mail'){
      await opener.click();
      const input=page.getByRole('textbox',{name:c.addressLabel});
      try{await input.fill('editing');}finally{releaseRead();}
      await page.waitForLoadState('networkidle');
      assert.equal(await reply.count(),0);
      assert.equal(await input.inputValue(),'editing');
      assert.equal(mailChecks,1,'only Venue email checks mail records');
      assert.ok(await input.evaluate(el=>el.matches(':focus')));
      return;
    }
    await page.waitForLoadState('networkidle');
    assert.equal(new URL(page.url()).pathname,entry==='non-owner'?'/account/venues/'+venueId:remote);
    const opens=entry!=='non-owner';
    assert.deepEqual(reads,fromEmail?[{installationId},{installationId}]:opens?[{installationId}]:[]);
    assert.equal(await page.locator('.remote-setup').count(),opens?1:0);
    const field=page.getByRole('textbox',{name:'Name for your address'});
    assert.equal(await field.count(),0);
    assert.equal(await opener.count(),check&&(!details||entry==='domain without choice')?1:0);
    if(entry==='expired save'||entry==='plan ended'){
      await navigate(emailPage);
      const expired=entry==='expired save';
      await page.route('**/venue-email/'+(expired?'save':'save-domain'),route=>route.fulfill({
        status:expired?401:403,json:{error:expired?'unauthorized':'venue_email_connected_required'}}));
      const input=expired?reply:page.locator('#venue-email-from input');
      await input.fill('office@example.test');await input.press('Enter');
      await page.getByText(expired?c.pairSession:c.venueEmailConnectedRequired,{exact:true}).waitFor();
      assert.ok(await (expired?page.getByRole('alert'):page.locator('h1')).evaluate(el=>el.matches(':focus')));
      return;
    }
    if(entry==='email permission'){
      await navigate(emailPage);
      await reply.fill('draft@example.test');
      await navigate(remote);
      await opener.waitFor();
      await navigate(emailPage);
      assert.equal(await reply.inputValue(),'');
      await page.route('**/remote-access/status',route=>route.fulfill({status:403,json:{error:'permission_denied'}}));
      await page.getByRole('button',{name:c.refreshStatus}).click();
      await page.getByText(c.permissionBusiness,{exact:true}).waitFor();
      assert.equal(await page.getByRole('button',{name:c.retry,exact:true}).count(),0);
      assert.ok(await page.getByText(c.permissionBusiness,{exact:true}).evaluate(el=>el.matches(':focus')));
      const actions=page.locator('.permission-actions');
      assert.equal(await actions.getByRole('link',{name:c.permissionBack}).getAttribute('href'),'/account/settings');
      assert.ok(await actions.getByRole('button',{name:c.signout}).isVisible());
      return;
    }
    if(entry==='cursor')assert.ok(await page.locator('#remote-name-public').evaluate(el=>el.matches(':focus')));
    if(entry==='check and cancel'){
      await page.setViewportSize({width:1280,height:900});
      const choose=page.locator('.remote-setup wt-button').filter({hasText:c.addressChoose});
      const domainButton=page.locator('.remote-setup wt-button').filter({hasText:c.remoteCustom});
      const [first,second]=await layoutPair(choose,domainButton);
      assert(first&&second);
      assert.deepEqual([await choose.getAttribute('variant'),second.y-first.y,second.x-first.x-first.width],['primary',0,8]);
      await page.setViewportSize({width:390,height:900});
      await page.getByText(c.remoteCustom,{exact:true}).click();
      await page.locator('wt-input[name=remoteHostname] input').fill('draft.cafe.example');
      await page.keyboard.press('Escape');
      await dialog.waitFor({state:'hidden'});
    }
    if(passkey||entry==='late verification')await page.route('**/action-proof',async route=>{
      await pendingRead;
      if(passkey)await route.fallback();
      else await route.fulfill({json:{methods:['email'],freshUntil:null}});
    },{times:1});
    const requested=entry==='late verification'?page.waitForRequest('**/action-proof'):undefined;
    if(check&&!details){
      await opener.click();
      await dialog.getByRole('dialog',{name:'Choose name',exact:true}).waitFor();
      await dialog.getByRole('textbox',{name:c.addressLabel}).waitFor();
    }
    if(entry==='late verification'){
      await field.fill('casa');
      await page.locator('#address-check').click();
      await dialog.getByRole('button',{name:c.addressChoose}).click();
      await requested;
      await dialog.locator('[aria-busy=true]').first().waitFor();
      try{
        await navigate(emailPage);
        await reply.fill('writing@example.test');
      }finally{releaseRead();}
      await page.waitForLoadState('networkidle');
      assert.equal(await page.locator('.remote-setup').count(),0);
      assert.equal(await reply.inputValue(),'writing@example.test');
      assert.deepEqual(claims,[]);
      assert.ok(await reply.evaluate(input=>input.matches(':focus')));
      return;
    }
    if(entry.startsWith('limited')){
      assert.equal(await reply.count(),0);
      assert.equal(await page.getByText(c.venueEmailFailed,{exact:true}).count(),0);
      const choose=entry==='limited choice';
      await page.route('**/remote-access/'+(choose?'claim-name':'check-name'),route=>route.fulfill({status:429,headers:{'retry-after':'2'},json:{error:'rate_limited'}}));
      await field.fill('casa');
      await page.locator('#address-check').click();
      if(choose)await dialog.getByRole('button',{name:c.addressChoose}).click();
      const row=page.locator('wt-form-actions').filter({hasText:choose?c.addressChoose:c.addressCheck});
      await page.getByText(c.limited,{exact:true}).waitFor();
      assert.equal(await row.getByRole('alert').count(),1);
      assert.ok(await row.getByRole('alert').evaluate(line=>line.matches(':focus')));
      if(!choose){
        await navigate(emailPage);
        const retry=page.getByRole('button',{name:c.retry,exact:true});
        assert.equal(await page.getByText(c.venueEmailUnavailable,{exact:true}).count(),0);
        assert.ok(await retry.isDisabled());
        const refusal=page.locator('wt-form-actions').filter({has:retry}).getByRole('alert');
        assert.equal(await refusal.count(),1);
        assert.equal(await refusal.innerText(),c.limited);
        await retry.click({timeout:5000});
        await reply.waitFor();
        assert.ok(await reply.evaluate(input=>input.matches(':focus')));
        await page.route('**/remote-access/status',route=>route.abort(),{times:1});
        await page.getByRole('button',{name:c.refreshStatus}).click();
        await refusal.waitFor();
        assert.ok(await refusal.evaluate(line=>line.matches(':focus')));
        await page.route('**/remote-access/status',route=>route.abort(),{times:1});
        await retry.click();
        await refusal.waitFor();
        assert.ok(await refusal.evaluate(line=>line.matches(':focus')));
      }
      return;
    }
    if(entry==='invalid name'||entry==='taken name'){
      await field.fill(entry==='invalid name'?'casa-':'admin');
      await page.getByRole('button',{name:c.addressCheck}).click();
      await page.getByText(entry==='invalid name'?c.addressInvalid:c.addressTaken).waitFor();
      assert.ok(await field.evaluate(el=>el.matches(':focus')));
      return;
    }
    if(entry==='cursor'){
      await field.press('Home');
      await field.pressSequentially('El');
      assert.equal(await field.inputValue(),'elcasa-nandu-cia');
      return;
    }
    if(entry==='co-owner'){
      await field.press('Enter');
      await page.waitForLoadState('networkidle');
      await page.getByText(c.addressSettingUp,{exact:true}).waitFor();
      assert.equal(await field.count(),0);
      assert.ok(await page.locator('#remote-name-public').evaluate(el=>el.matches(':focus')));
      return;
    }
    const step=page.locator('.action-window');
    const code=step.locator('wt-input[name=actionProofCode] input');
    const verify=step.locator('[data-confirm]:not([aria-disabled=true])').getByRole('button',{name:c.factorVerify});
    if(entry==='change action'){
      await field.press('Enter');
      await dialog.getByRole('button',{name:c.addressChoose}).click();
      const panel=page.locator('.remote-setup');
      await step.getByRole('button',{name:c.billingBackupCancel}).click();
      await panel.getByRole('button',{name:c.addressStop.replace('{a}',own)}).click();
      await step.getByRole('button',{name:c.addressStopConfirm}).click();
      await step.getByRole('dialog',{name:'Verify it’s you to stop using your domain'}).waitFor();
      await code.fill('123456');
      assert.deepEqual(applies,[]);
      await verify.click();
      await panel.getByText(c.remoteSaved).waitFor();
      assert.deepEqual(claims,[]);
      assert.equal(applies.length,1);
      return;
    }
    if(details){
      const panel=page.locator('.remote-setup');
      const replacement=entry==='domain conflict'||entry==='domain'||entry==='open'?chosen:assigned;
      const list=panel.locator('.public-addresses').filter({has:page.getByRole('heading',{name:c.remotePublic,exact:true})});
      assert.equal(await list.count(),1);
      const older=list.getByText('Older addresses',{exact:true});
      assert.equal(await older.count(),entry==='blocked'?0:1);
      const rows=list.locator('.venue-fact:has(#remote-name-public), wt-disclosure .venue-fact');
      const values=rows.locator('.fact-value');
      if(entry!=='blocked'){
        assert.equal(await values.last().isVisible(),false);
        await older.click();
        await values.last().waitFor();
      }
      assert.deepEqual(await values.allTextContents(),[
        ...(domain?[own]:[]),...(replacement===chosen?[chosen]:[]),assigned
      ]);
      assert.deepEqual(await rows.locator('a').evaluateAll(nodes=>nodes.map(a=>a.getAttribute('href'))),
        [...(domain?[own]:[]),...(replacement===chosen?[chosen]:[]),...(entry==='open'?[]:[assigned])].map(a=>'https://'+a));
      if(entry==='open'){
        await page.setViewportSize({width:1280,height:900});
        const [linked,plain]=await values.evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect()));
        assert(linked&&plain);
        assert.deepEqual([plain.height,(await older.boundingBox())?.x,plain.x],[linked.height,linked.x,linked.x]);
        await page.setViewportSize({width:390,height:900});
        await page.context().grantPermissions(['clipboard-read','clipboard-write']);
        for(const address of [chosen,assigned]){
          const button=list.getByRole('button',{name:'Copy '+address,exact:true});
          assert.equal(await button.count(),1,address);
          await button.click();
          await t.waitFor(async()=>assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'https://'+address));
        }
      }
      if(entry==='blocked'){
        await panel.getByText('Blocked by Waitron',{exact:true}).waitFor();
        await panel.getByText('Links and QR codes with this address no longer work.').waitFor();
        await panel.getByText('Name registered to someone else.').waitFor();
        assert.equal(await panel.locator('time').getAttribute('datetime'),'2026-12-20T14:00:00Z');
        assert.equal(await panel.getByRole('link',{name:'help@example.com'}).getAttribute('href'),'mailto:help@example.com');
        assert.equal(await panel.getByRole('link',{name:chosen}).count(),0);
      }
      const input=page.locator('wt-input[name=remoteHostname] input');
      assert.equal(await input.isVisible(),false);
      if(!domain){
        await panel.getByText(c.remoteCustom,{exact:true}).click();
        await input.waitFor();
        if(entry==='open'){
          await input.fill(chosen);
          assert.ok(await page.getByRole('button',{name:c.remoteReview}).isDisabled());
        }
        assert.equal(await panel.getByRole('button',{name:/Stop using/}).count(),0);
        return;
      }
      if(entry==='domain without choice'){
        await opener.click();
        await field.press('Enter');
        await dialog.getByText('New links and QR codes will keep using '+own+'.').waitFor();
        await page.keyboard.press('Escape');
      }
      assert.equal(await input.count(),0);
      assert.equal(await page.getByRole('button',{name:c.remoteReview}).count(),0);
      const stop=panel.getByRole('button',{name:'Stop using '+own});
      if(entry==='domain'){
        await page.route('**/action-proof',route=>route.abort(),{times:2});
        await stop.click();
        await step.getByRole('button',{name:c.addressStopConfirm}).click();
        await step.getByRole('alert').filter({hasText:c.requestFailed}).waitFor();
        await step.getByRole('button',{name:c.billingBackupCancel}).click();
        assert.equal(await page.getByText(c.requestFailed,{exact:true}).count(),0);
        assert.deepEqual(applies,[]);
      }
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      if(entry==='domain pending')await page.route('**/action-proof',async route=>{await pendingRead;await route.fallback();},{times:1});
      const reading=entry==='domain pending'?page.waitForRequest('**/action-proof'):undefined;
      await stop.click();
      const confirmation=step.filter({has:page.getByRole('dialog',{name:'Stop using '+own+'?',exact:true})});
      assert.ok(await confirmation.getByRole('button',{name:c.billingBackupCancel}).evaluate(el=>el.matches(':focus')));
      assert.equal(await input.count(),0);
      assert.equal(await confirmation.locator('strong').textContent(),replacement);
      assert.equal(await confirmation.locator('p:has(strong)').innerText(),'Guests will use '+replacement+' instead.');
      await confirmation.getByText(c.remoteInterruption).waitFor();
      await confirmation.getByText('Links and QR codes with '+own+' will stop working.').waitFor();
      if(entry==='domain conflict'){
        await page.route('**/remote-access/apply',route=>route.fulfill({status:409,json:{error:'revision_conflict'}}));
        await confirmation.getByRole('button',{name:c.addressStopConfirm}).click();
        const line=panel.locator('wt-form-actions').filter({has:page.locator('#stop-domain-button')}).getByRole('alert');
        await line.filter({hasText:c.remoteConflict}).waitFor();
        assert.ok(await line.evaluate(el=>el.matches(':focus')));
        return;
      }
      if(entry==='domain pending'){
        await confirmation.getByRole('button',{name:c.addressStopConfirm}).click();await reading;
        assert.equal(await confirmation.getByRole('button',{name:c.billingBackupCancel}).isEnabled(),true);
      }
      await confirmation.getByRole('button',{name:c.billingBackupCancel}).click();
      releaseRead();
      assert.equal(await input.count(),0);
      assert.ok(await stop.evaluate(el=>el.matches(':focus')));
      assert.deepEqual(applies,[]);
      await stop.click();
      await confirmation.getByRole('button',{name:'Stop using it'}).click();
      await panel.getByText(c.remoteSaved).waitFor();
      assert.deepEqual(applies,[{installationId,kind:'public',hostname:replacement,expectedRevision:'1'}]);
      assert.equal(await values.first().textContent(),replacement);
      await panel.getByText(c.remoteCustom,{exact:true}).click();
      assert.equal(await input.inputValue(),'');
      assert.ok(await dialog.locator('#remote-review button').isDisabled());
      return;
    }
    if(save){
      await field.press('Enter');
      const choose=dialog.getByRole('button',{name:c.addressChoose});
      if(entry==='email only')assert.ok(await choose.isDisabled());
      else await choose.click();
      if(entry==='ineligible during claim'){
        await dialog.waitFor({state:'hidden'});
        await page.getByText(c.forbidden,{exact:true}).waitFor();
        assert.deepEqual(errors,[]);
        assert.equal(await opener.count(),0);
        return;
      }
      const panel=page.locator('.remote-setup');
      if(passkey){
        assert.equal(await panel.locator('.action-proof').count(),0);
        assert.equal(await dialog.getByRole('button',{name:c.addressChoose}).getAttribute('aria-busy'),'true');
        releaseRead();
        if(entry==='no passkey support'){
          await step.getByText(c.passkeyUnavailable,{exact:true}).waitFor();
          assert.deepEqual(claims,[]);
          return;
        }
      }
      if(entry==='email only'){
        await dialog.locator('wt-form-actions').filter({hasText:c.addressChoose}).getByRole('link',{name:c.accountSettings}).waitFor();
        assert.equal(await page.getByText(c.actionProofEmail).count(),0);
        await dialog.getByRole('button',{name:'Back'}).click();
        await field.waitFor();
        assert.deepEqual(claims,[]);
        return;
      }
      if(entry==='leave'){
        await code.waitFor();
        await page.evaluate(()=>{
          history.pushState(null,'','/account');
          window.dispatchEvent(new PopStateEvent('popstate'));
        });
        await page.locator('.remote-setup').waitFor({state:'hidden'});
        await page.goBack();
        await page.locator('.remote-setup').waitFor();
        assert.equal(await step.count(),0);
        assert.equal(await page.locator('.action-proof').count(),0);
        await page.waitForLoadState('networkidle');
        assert.deepEqual(claims,[]);
        return;
      }
      if(entry==='verify'){
        await step.getByRole('dialog',{name:c.verifyPublicAddress}).waitFor();
        await code.fill('123456');
        assert.equal(await page.locator('.action-proof').count(),0);
        const cancel=step.locator('wt-button[slot=cancel]');
        assert.equal(await cancel.evaluate(el=>{
          const range=document.createRange();
          range.selectNodeContents(el);
          return range.getClientRects().length;
        }),1,'Cancel fits on one line');
        assert.deepEqual(claims,[]);
        await verify.click();
      }
      if(entry==='lost'){
        await dialog.getByText('Waitron Cloud did not answer. The address may already be yours.').waitFor();
        await dialog.getByRole('heading',{name:'Choose casa-nandu-cia.es.waitron.io?'}).waitFor();
        const cancel=dialog.getByRole('button',{name:c.billingBackupCancel});
        assert.equal(await cancel.count(),1);
        await cancel.click();
        await dialog.waitFor({state:'hidden'});
        await opener.click();
        await dialog.getByText(c.addressNoAnswer).waitFor();
        await page.keyboard.press('Escape');
        await dialog.waitFor({state:'hidden'});
        await opener.click();
        await dialog.getByRole('button',{name:c.remoteCheckAgain}).click();
      }
      if(entry==='taken'||entry==='unsaved'){
        await dialog.getByText(entry==='taken'?c.addressTaken:c.requestFailed).waitFor();
        assert.equal(await field.inputValue(),'casa-nandu-cia');
      }else{
        await panel.getByText('New links and QR codes will use it when it is ready.',{exact:true}).waitFor();
        assert.equal(await field.count(),0);
        await panel.getByText('casa-nandu-cia.es.waitron.io',{exact:true}).waitFor();
        assert.equal(await panel.getByRole('link',{name:'casa-nandu-cia.es.waitron.io'}).count(),0);
      }
      if(entry==='taken'||entry==='unsaved')assert.ok(await field.evaluate(el=>el.matches(':focus')));
      if(entry==='taken'||entry==='unsaved'){
        await field.fill('another-name');
        await field.press('Enter');
        await dialog.locator('#address-back').waitFor();
        assert.deepEqual(await dialog.getByRole('alert').allInnerTexts(),[]);
      }
      if(entry==='lost')assert.ok(await panel.locator('#remote-name-public').evaluate(el=>el.matches(':focus')));
      if(entry==='verify'){
        assert.equal(await panel.getByText(c.remoteNoAnswer,{exact:true}).count(),1);
        assert.equal(reads.length,2,'initial read and claim only');
        assert.equal(await reply.count(),0);
        assert.ok(await panel.locator('#remote-name-public').evaluate(el=>el.matches(':focus')));
      }
      assert.deepEqual(claims,[{installationId,label:'casa-nandu-cia'}]);
    }else if(check){
      assert.equal(await field.inputValue(),'casa-nandu-cia');
      const button=page.getByRole('button',{name:'Check name'});
      await page.getByText('casa-nandu-cia.es.waitron.io',{exact:true}).waitFor();
      await field.fill('casa-');
      assert.equal(await field.getAttribute('aria-invalid'),'false');
      await field.fill('');
      await button.click();
      assert.equal(await field.getAttribute('aria-invalid'),'true');
      assert.equal(await page.locator('wt-input[name=addressLabel]').evaluate(el=>(el as HTMLElement & {error:string}).error),'');
      assert.ok(await field.evaluate(el=>el.matches(':focus')));
      for(const value of ['','-bad','with.dot','ñ','end-']){
        await field.fill(value);
        assert.equal(await button.isDisabled(),true);
        assert.equal(await page.getByText(value+'.es.waitron.io',{exact:true}).count(),0);
      }
      const draft=page.locator('wt-input[name=remoteHostname] input');
      await field.fill('ADMIN');
      await field.press('Enter');
      await page.getByText('This address is unavailable.').waitFor();
      await field.fill('offline');
      await button.click();
      await page.getByText(c.requestFailed).waitFor();
      await field.fill('New-NAME');
      await page.route('**/remote-access/check-name',async route=>{
        await pendingRead;
        await route.fallback();
      },{times:1});
      assert.equal(await field.inputValue(),'new-name');
      await page.getByText('new-name.es.waitron.io',{exact:true}).waitFor();
      await button.click();
      assert.equal(await button.getAttribute('aria-busy'),'true');
      releaseRead();
      const question=page.getByRole('heading',{name:'Choose new-name.es.waitron.io?'});
      await question.waitFor();
      assert.equal(await dialog.getByRole('dialog',{name:'Choose new-name.es.waitron.io?',exact:true}).count(),1);
      assert.equal(await dialog.getByRole('heading').count(),1);
      assert.equal(await dialog.locator('wt-form-actions').evaluate(row=>row.parentElement?.assignedSlot?.name),'footer');
      assert.ok(await dialog.getByRole('button',{name:'Back',exact:true}).evaluate(el=>el.matches(':focus')));
      await page.getByText('You cannot change it later.').waitFor();
      await dialog.getByRole('button',{name:'Back',exact:true}).click();
      assert.equal(await field.inputValue(),'new-name');
      assert.ok(await field.evaluate(el=>el.matches(':focus')));
      await field.press('Escape');
      await dialog.waitFor({state:'hidden'});
      assert.deepEqual(claims,[]);
      assert.ok(await opener.evaluate(el=>el.matches(':focus')));
      await page.getByText(c.remoteCustom,{exact:true}).click();
      assert.equal(await draft.inputValue(),'draft.cafe.example');
      assert.deepEqual(checks,['admin','offline','new-name'].map(label=>({installationId,label})));
    }
    assert.equal(await page.getByRole('button',{name:c.remoteSetup,exact:true}).count(),0);
  });
}
