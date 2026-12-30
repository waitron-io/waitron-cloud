import type {Page,Request} from 'playwright';

// Record only static endpoint names and timing, never reset tokens, cookies or bodies.
export function portalTrace(page:Page) {
 const started=performance.now(),events:object[]=[],requests=new WeakMap<Request,number>();
 const paths=new Set(['/api/account/session','/api/account/session/activity','/api/account/login','/api/account/password-reset/request','/api/account/password-reset/complete','/api/account/translation-consent','/api/account/signup/complete','/api/account/alerts','/api/account/usage/read','/api/account/installations','/api/account/backups/list','/api/account/recovery/inspect','/api/account/recovery/approve','/api/account/recovery/replace','/api/account/recovery/close','/api/account/remote-access/status','/api/account/remote-access/dns','/api/account/remote-access/apply',
  '/api/account/owner-recovery/complete','/api/account/owner-recovery/email-complete','/api/account/action-proof','/api/account/sessions','/api/account/security/email/verify','/api/account/passkeys','/api/account/passkeys/registration/options','/api/account/passkeys/registration/verify']);
 const record=(event:object)=>{events.push({ms:Math.round(performance.now()-started),...event});if(events.length>100)events.shift();};
 const details=(request:Request)=>{const path=new URL(request.url()).pathname;return paths.has(path)?{method:request.method(),path}:undefined;};
 page.on('request',request=>{const data=details(request);if(data){requests.set(request,performance.now());record({event:'request',...data});}});
 page.on('response',response=>{const request=response.request(),data=details(request);if(data)record({event:'response',...data,status:response.status(),elapsed:Math.round(performance.now()-(requests.get(request)??performance.now()))});});
 page.on('requestfinished',request=>{const data=details(request);if(data)record({event:'finished',...data,elapsed:Math.round(performance.now()-(requests.get(request)??performance.now()))});});
 page.on('requestfailed',request=>{const data=details(request);if(data)record({event:'failed',...data,elapsed:Math.round(performance.now()-(requests.get(request)??performance.now()))});});
 page.on('pageerror',()=>record({event:'pageerror'}));
 page.on('framenavigated',frame=>{if(frame===page.mainFrame()){const path=new URL(frame.url()).pathname;record({event:'navigation',path:['/account','/account/settings','/account/venues','/account/remote-access','/account/billing','/recover','/login'].includes(path)?path:'other'});}});
 return {events,stage:(stage:string)=>record({stage})};
}

export async function waitForInitialSession(page:Page,origin:string,report:(details:string)=>void) {
 const trace=portalTrace(page);
 let stage='initial navigation';
 try {
  trace.stage(stage);await page.goto(`${origin}/account/settings`);
  stage='initial signed-in screen';trace.stage(stage);
  await page.getByRole('heading', {name: 'Account security', exact: true}).waitFor();
 } catch(error) {
  // A broken page must not make failure reporting wait indefinitely or expose its content.
  let timer:ReturnType<typeof setTimeout>|undefined;
  const snapshot=await Promise.race([
   page.evaluate(()=>{
    const heading=document.querySelector('h1')?.textContent?.trim();
    return {heading:heading===undefined?'absent':['Your account','Sign in','Tu cuenta','Inicia sesión'].includes(heading)?heading:'other',clock:new Date().toISOString()};
   }).catch(()=>({unavailable:true})),
   new Promise<{unavailable:true}>(resolve=>{timer=setTimeout(()=>resolve({unavailable:true}),250);}),
  ]).finally(()=>clearTimeout(timer));
  try {report(JSON.stringify({stage,browser:trace.events,snapshot}));} catch {}
  throw error;
 }
}

// Failure reporting has its own small budget and cannot replace the failed check.
export async function failPortalWait(page:Page,trace:ReturnType<typeof portalTrace>,stage:string,error:unknown,report:(details:string)=>void):Promise<never>{
 let timer:ReturnType<typeof setTimeout>|undefined;
 const snapshot=await Promise.race([
  Promise.resolve().then(()=>page.evaluate(()=>{
   const app=(window as any).app,usage=app?.usage;
   const flag=(value:unknown)=>typeof value==='boolean'?value:'unavailable';
   const panel=(read:()=>object)=>{try{return read();}catch{return {unavailable:true};}};
   const session=app?.session?.state?.kind;
   const failure=usage?.error;
   return {clock:new Date().toISOString(),
    path:['/account','/account/settings','/account/venues','/account/remote-access','/account/billing','/recover','/login'].includes(app?.path)?app.path:'other',
    session:['checking','unavailable','anonymous','authenticated'].includes(session)?session:'other',
    enrollment:panel(()=>{
     const add=document.querySelector('#passkey-add')?.shadowRoot?.querySelector('button');
     const role=document.querySelector('#passkey-feedback')?.getAttribute('role');
     return {panel:!!document.querySelector('#enrollment-security-heading'),
      add:add?add.disabled?'disabled':'enabled':'absent',busy:add?.getAttribute('aria-busy')==='true',
      feedback:role==='alert'||role==='status'?role:'absent'};
    }),
    recovery:panel(()=>{const recovery=app?.recovery;return recovery?{pending:flag(recovery.pending),uncertain:flag(recovery.uncertain),codePresent:typeof recovery.code==='string'&&recovery.code.length>0,viewPresent:recovery.view!==undefined}:{unavailable:true};}),
    remote:panel(()=>{const remote=app?.remote;return remote?{pending:flag(remote.pending),viewPresent:remote.view!==undefined,confirmationPresent:remote.confirmation!==undefined,errorPresent:remote.error!==undefined,hostnameChanged:flag(remote.hostnameChanged)}:{unavailable:true};}),
    installations:panel(()=>{const installations=app?.installations;return installations?{loaded:flag(installations.loaded),pending:flag(installations.pending)}:{unavailable:true};}),
    usage:usage?{pending:flag(usage.pending),loaded:flag(usage.loaded),
     error:failure===undefined?'absent':['limited','unavailable','pairSession','permissionBusiness','forbidden'].includes(failure)?failure:'other',
     waiting:Number.isFinite(usage.waiting)&&usage.waiting>=0?Math.ceil(usage.waiting):'unavailable',
     organisationSelected:typeof usage.organisationId==='string',hasSummary:usage.summary!==undefined}: undefined};
  })).catch(()=>({unavailable:true})),
  new Promise<{unavailable:true}>(resolve=>{timer=setTimeout(()=>resolve({unavailable:true}),250);}),
 ]).finally(()=>clearTimeout(timer));
 try{report(JSON.stringify({stage,browser:trace.events,snapshot}));}catch{}
 throw error;
}
