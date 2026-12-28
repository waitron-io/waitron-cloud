import {createMailCapture} from '../../../packages/account-http/test/mail-capture.ts';
import {TranslationFixture} from './translation-fixture.ts';
import type {AccountHttpConfig,BillingAccountOptions,FactorConfig} from '../../../packages/account-http/src/config.ts';
import type {CaptureOptions} from '../../../packages/backups/src/captures.ts';
import {generateKeyPairSync} from 'node:crypto';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import type {IncomingMessage,ServerResponse} from 'node:http';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import {emailLoginPolicy, database } from '../../../packages/account-http/test/fixtures.ts';
import { startAccountServer } from '@waitron-cloud/account-http';
import { loadPortalAssets } from '../../../packages/account-http/src/portal.ts';
import { EmailWorker, createLocalAccountMailer, createLeaseIssuer } from '@waitron-cloud/registration';

export async function addVirtualAuthenticator(context: BrowserContext, page: Page) {
  const session = await context.newCDPSession(page);
  await session.send('WebAuthn.enable');
  const {authenticatorId} = await session.send('WebAuthn.addVirtualAuthenticator', {options: {
    protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true,
    isUserVerified: true, automaticPresenceSimulation: true,
  }});
  return {authenticatorId, async close() {
    await session.send('WebAuthn.removeVirtualAuthenticator', {authenticatorId}).catch(() => undefined);
    await session.send('WebAuthn.disable').catch(() => undefined);
    await session.detach().catch(() => undefined);
  }};
}
export async function startPortalFixture(captures?:CaptureOptions,remoteResolve?:(name:string)=>Promise<string[]>,factor?:FactorConfig,translation?:{pageBytes?:number},requireEnrollment=false,liveGuestMenu=false,operator?:string|{id:string;venues:true},billingAccount?:BillingAccountOptions,country?:string|{code:string;planMode:'test-venue-levels'},pairing?:AccountHttpConfig['setupPairing']|{demo:true},turnstileFetch?:typeof fetch,contactEmail?:string) {
  const db = await database();
  const reserved = createServer();
  await new Promise<void>(resolve => reserved.listen(0, '127.0.0.1', resolve));
  const address = reserved.address(); assert.ok(address && typeof address !== 'string');
  await new Promise<void>(resolve => reserved.close(() => resolve()));
  // WebAuthn requires an RP ID that is a domain; localhost remains a secure-context exception.
  const origin = `http://localhost:${address.port}`;
  let running: Awaited<ReturnType<typeof startAccountServer>> | undefined;
  let browser: Browser | undefined;
  let translations:TranslationFixture|undefined;
  try {
    const issuer=createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'));
    translations=translation?new TranslationFixture(db.pool,issuer,origin,translation.pageBytes):undefined;
    const countryCode = typeof country === 'string' ? country : country?.code;
    const setupPairing = pairing && 'publicKey' in pairing ? pairing : undefined;
    const demoPairing = !!pairing && 'demo' in pairing;
    const planMode = billingAccount || setupPairing || liveGuestMenu ? 'test-venue-levels' : typeof country === 'object' ? country.planMode : undefined;
    running = await startAccountServer({operatorAccountId:typeof operator==='string'?operator:operator?.id,operatorVenues:typeof operator==='object'&&operator.venues,billingAccount,planMode,liveGuestMenu,translation:!!translation,translationMachine:translations?.machine,captures,remoteResolve,factor:factor??{keys:null,policy:emailLoginPolicy},leaseIssuer:issuer,pool: db.pool, outbox: db.outbox, port: address.port,
      turnstileFetch, config: {portalOrigin: origin, production: false, rateKey: db.rateKey, trustedProxyIps: [], contactEmail, requireEnrollment,countryCode,setupPairing,demoPairing,
        ...(turnstileFetch ? {turnstile: {siteKey: 'test-site', secretKey: 'test-secret'}} : {})},
      portalAssets: await loadPortalAssets(new URL('../dist', import.meta.url).pathname)});
    translations?.attach(running.server);
    const trace:object[]=[];const traceStarted=performance.now();
    const tracedPaths=new Set(['/api/account/session','/api/account/session/activity','/api/account/login','/api/account/password-reset/complete','/api/account/translation-consent',
      '/api/account/operator/venues/read','/api/account/operator/venues/address-lookup']);
    let requestId=0;
    running.server.on('request',(request,response)=>{
      const path=request.url?.split('?')[0];if(!path||!tracedPaths.has(path))return;
      const id=++requestId,started=performance.now();
      const record=(phase:string)=>{trace.push({id,path,method:request.method,phase,status:response.headersSent?response.statusCode:undefined,ms:Math.round(performance.now()-traceStarted),elapsed:Math.round(performance.now()-started),pool:{total:db.pool.totalCount,idle:db.pool.idleCount,waiting:db.pool.waitingCount}});if(trace.length>100)trace.shift();};
      record('request');response.on('finish',()=>record('finish'));response.on('close',()=>record('close'));
    });
    browser = await chromium.launch({headless: true});
    // Without a listener, Playwright may never report that a request which already ended has finished.
    browser.on('context', context => context.on('requestfinished', () => undefined));
    const mailCapture = createMailCapture({pool: db.pool, inbox: process.env.MAILPIT_TEST_URL!, mailer: createLocalAccountMailer({
      port: Number(process.env.MAILPIT_TEST_SMTP_PORT), portalOrigin: origin,
    })});
    const worker = new EmailWorker(db.pool, db.outbox, mailCapture.mailer);
    return {origin, browser, db, issuer,trace,translation:translations,
      loseRecoveryReply(action: 'approve' | 'replace') {
        // Drop the socket after the handler commits, so reconciliation uses ordinary browser networking.
        return new Promise<{status: number; body: string}>(resolve => {
          const server=running!.server;
          const hook = (request:IncomingMessage,response:ServerResponse) => {
            if(request.url!==`/api/account/recovery/${action}`)return;
            server.removeListener('request',hook);
            response.end=(body?: unknown)=>{
              resolve({status:response.statusCode,body:String(body??'')});
              request.socket.destroy();return response;
            };
          };
          server.prependListener('request',hook);
        });
      },
      loseMachineReply(action: string) {
        const server=running!.server;
        const hook: Parameters<typeof server.prependListener>[1] = (request, response) => {
          if(request.url!==`/api/installations/${action}`)return;
          server.removeListener('request',hook);
          response.end=()=>{request.socket.destroy();return response;};
        };
        server.prependListener('request',hook);
      },
      loseAccountReply(path: string, loss: 'whole'|'body' = 'whole') {
        const server=running!.server;
        const hook = (request:IncomingMessage, response:ServerResponse) => {
          if(request.url!==`/api/account${path}`)return;
          server.removeListener('request',hook);
          response.write=()=>true;
          if(loss==='whole')response.writeHead=()=>response;
          response.end=()=>{
            if(loss==='body'){response.flushHeaders();setTimeout(()=>request.socket.destroy(),50);}
            else request.socket.destroy();
            return response;
          };
        };
        server.prependListener('request',hook);
      },
      mailEvidence: mailCapture.evidence,
      async drainMail() { while (await mailCapture.runOnce(worker)) {} },
      async close() { translations?.close(); await browser?.close(); await running?.close(); await db.close(); },
    };
  } catch (error) { translations?.close(); await browser?.close(); await running?.close(); await db.close(); throw error; }
}
/** Every test file shares one inbox, so a test empties it only of its own address. Mailpit also matches part of an address: pass a whole one that no other file uses. */
export async function forgetMail(email: string) {
  const query = encodeURIComponent(`to:"${email}"`);
  assert.equal((await fetch(`${process.env.MAILPIT_TEST_URL!}/api/v1/search?query=${query}`, {method: 'DELETE'})).status, 200);
}
export async function mailFor(email: string, subject: string, evidence?: () => Promise<object>): Promise<string> {
  const inbox = process.env.MAILPIT_TEST_URL!;
  const response = await fetch(`${inbox}/api/v1/messages`);
  const list = await response.json() as {messages: {ID: string; Subject: string; To: {Address: string}[]}[]};
  const found = list.messages.find(message => message.Subject === subject && message.To.some(to => to.Address === email));
  if (!found) {
    let boundaries: object;
    try { boundaries = await evidence?.() ?? {}; } catch { boundaries = {boundaries: 'unavailable'}; }
    const knownSubjects = new Set(['Your Waitron Cloud verification code', 'Tu código de verificación de Waitron Cloud', 'Verify your Waitron Cloud email', 'Verifica tu correo de Waitron Cloud',
      'Reset your Waitron Cloud password', 'Restablece tu contraseña de Waitron Cloud',
      'Your Waitron Cloud password changed', 'Tu contraseña de Waitron Cloud ha cambiado',
      'Waitron Cloud: a venue needs attention', 'Waitron Cloud: un local necesita atención',
      'Waitron Cloud: venue check recovered', 'Waitron Cloud: comprobación recuperada']);
    const metadata = list.messages.slice(0, 50).map(message => ({
      subject: knownSubjects.has(message.Subject) ? message.Subject : 'other',
      recipients: message.To.slice(0, 10).map(to => /^[a-zA-Z0-9_.+-]{1,100}@example\.test$/.test(to.Address) ? to.Address : 'other'),
    }));
    const diagnostic = { ...boundaries, inbox: {status: response.status, listed: list.messages.length,
      subjectMatches: list.messages.filter(message => message.Subject === subject).length,
      recipientMatches: list.messages.filter(message => message.To.some(to => to.Address === email)).length,
      combinedMatches: 0, messages: metadata} };
    assert.ok(found, `Missing ${subject} message. Mail capture: ${JSON.stringify(diagnostic)}`);
  }
  const message = await (await fetch(`${inbox}/api/v1/message/${found.ID}`)).json() as {Text: string};
  return message.Text;
}

/** Every text below the page's header, also inside the shared controls. */
export const shownTexts=(page:Page)=>page.evaluate(()=>{
  const texts:string[]=[];
  const read=(node:Node)=>{
    if(node instanceof HTMLElement&&node.matches('header, style, svg, [aria-hidden=true]'))return;
    if(node.nodeType===Node.TEXT_NODE&&node.textContent!.trim())texts.push(node.textContent!.trim());
    for(const child of node instanceof Element&&node.shadowRoot?node.shadowRoot.childNodes:node.childNodes)read(child);
    if(node instanceof Element&&node.shadowRoot)for(const child of node.childNodes)read(child);
  };
  read(document.body);
  return texts;
});

export async function completeBrowserEmail(f:Awaited<ReturnType<typeof startPortalFixture>>,page:Page,email:string,locale:'en'|'es'='en') {
  await page.getByRole('heading',{name:locale==='en'?'Check your email':'Revisa tu correo',exact:true}).waitFor();
  await f.drainMail();const mail=await mailFor(email,locale==='en'?'Your Waitron Cloud verification code':'Tu código de verificación de Waitron Cloud',f.mailEvidence);
  const code=mail.match(/^([0-9]{6})$/m)?.[1];assert.ok(code);
  await page.locator('input[name=factorProof]').fill(code);
  await page.locator('#submit').click();
}

export async function contextSignIn(f:Awaited<ReturnType<typeof startPortalFixture>>,context:BrowserContext,email:string,password:string,locale:'en'|'es'='en') {
  const started=await context.request.post(`${f.origin}/api/account/login`,{headers:{origin:f.origin},data:{email,password,locale}});
  assert.equal(started.status(),202);const check=await started.json() as {emailRequired:boolean;challengeToken:string};assert.equal(check.emailRequired,true);
  await f.drainMail();const mail=await mailFor(email,locale==='en'?'Your Waitron Cloud verification code':'Tu código de verificación de Waitron Cloud',f.mailEvidence);
  const code=mail.match(/^([0-9]{6})$/m)?.[1];assert.ok(code);
  return context.request.post(`${f.origin}/api/account/login/email`,{headers:{origin:f.origin},data:{challengeToken:check.challengeToken,code}});
}

// Other journeys begin after the shared proof; account-action-proof-browser owns the real prompt.
export async function prepareBrowserActionWindow(f:Awaited<ReturnType<typeof startPortalFixture>>,page:Page|BrowserContext,accountId?:string){
 const context='context' in page?page.context():page;
 const cookie=(await context.cookies()).find(c=>c.name==='cloud_session'||c.name==='__Host-cloud_session');
 assert.ok(cookie,'the security journey needs a signed-in session');
 const {openProofWindow,prepareConnectionProof}=await import('../../../packages/registration/test/fixtures/action-proof.ts');
 if(accountId)await prepareConnectionProof(f.db.pool,accountId,cookie.value);else await openProofWindow(f.db.pool,cookie.value);
 // The page shares a proof read already under way with the next press, and that read may predate this window.
 // Playwright may never settle a read that a navigation interrupted, so only the current document's reads count.
 for(const open of context.pages()){
  const requests=await open.requests(),document=requests.findLastIndex(r=>r.isNavigationRequest()&&r.frame()===open.mainFrame());
  for(const request of requests.slice(document+1)){
   if(new URL(request.url()).pathname!=='/api/account/action-proof')continue;
   let timer:NodeJS.Timeout|undefined;
   const late=new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error("the page's /action-proof read did not finish within 8 seconds")),8000);});
   try{await Promise.race([request.response().then(response=>response?.finished()),late]);}finally{clearTimeout(timer);}
  }
 }
}
