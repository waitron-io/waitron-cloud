import {createHmac,randomBytes,timingSafeEqual,createHash} from 'node:crypto';
import {isIP} from 'node:net';
import {menuUnreachable,publicUnavailable,venueUnreachable} from './public-unavailable.ts';
import {bookingCreate,bookingPlace,isBookingPath,matchBookingPath} from './booking-paths.ts';
import {VenueContacts} from './venue-contacts.ts';
import {gatewayLiveGuestMenu,gatewayProductionGuestMenu,guestMenuAuthority} from './config.ts';
import {isHostname,isUuid} from './manifest.ts';
import {jsonType,matchOrderPath,orderBodyBytes,orderCollectionPath,orderLivePath,orderPagePolicy,orderRefusals,type OrderPath} from './order-paths.ts';
import {request} from 'node:https';
import {buffer} from 'node:stream/consumers';
import {pipeline} from 'node:stream/promises';
import {setTimeout as wait} from 'node:timers/promises';
import {isDeepStrictEqual} from 'node:util';
import type {IncomingMessage,ServerResponse} from 'node:http';
import type {ForwardCause} from './forward-report.ts';
export interface PublicGateRoute {venueId?:string;publicHostnames:string[];staffHostname:string;address:string;port:number}
type MenuKind='page'|'asset';
interface MenuForward<R> {
 port:number;
 match:(target:string)=>MenuKind|undefined;
 authorize:(route:Readonly<R>,signal:AbortSignal,hostname?:string)=>Promise<boolean>;
}
export interface PublicGateOptions<R extends PublicGateRoute=PublicGateRoute> {
 warn?:(route:R,limit:string)=>void;
 collectionLimit?:number;
 key:Buffer;ca?:string|Buffer;routes:()=>R[];difficulty?:number;now?:()=>number;
 menu?:MenuForward<R>;production?:boolean;retryName?:(host:string)=>boolean;contacts?:VenueContacts;
 beginForward?:(route:Readonly<R>,startedAt:number)=>((category:ForwardCause|null,observedAt:number)=>void)|undefined;
}
function reportableCollection(body:Buffer){
 try{
  const value=JSON.parse(body.toString());
  return value?.collection!==null&&typeof value?.collection==='object'&&!Array.isArray(value.collection)&&!Object.hasOwn(value,'table');
 }catch{return false;}
}
function submissionKey(body:Buffer,venue:string,booking:boolean):string|false|undefined{
 try{
  const value=JSON.parse(body.toString());
  if(!booking&&value&&Object.hasOwn(value,'table')&&!Object.hasOwn(value,'collection'))return false;
  return isUuid(value?.submissionId)?venue+':'+value.submissionId:undefined;
 }catch{return undefined;}
}
/** The box counts a check as collection only when its body names `collection`. */
function namesCollection(body:Buffer):boolean{
 try{return Object.hasOwn(JSON.parse(body.toString()),'collection');}catch{return false;}
}
function sourceBucket(ip:string):string{
 if(isIP(ip)===4)return ip;
 // URL canonicalisation handles embedded IPv4 without adding a dependency to the source-only gateway image.
 const address=new URL(`http://[${ip.split('%')[0]}]/`).hostname.slice(1,-1);
 const [start,end]=address.split('::'),left=start!.split(':').filter(Boolean),right=(end??'').split(':').filter(Boolean);
 const words=(end===undefined?left:[...left,...Array<string>(8-left.length-right.length).fill('0'),...right]).map(word=>parseInt(word,16));
 if(words.slice(0,5).every(word=>word===0)&&words[5]===0xffff)return [words[6]!>>>8,words[6]!&255,words[7]!>>>8,words[7]!&255].join('.');
 return words.slice(0,4).map(word=>word.toString(16)).join(':')+'/64';
}
const worker=`onmessage=async({data})=>{try{const encoder=new TextEncoder(),until=performance.now()+20000;for(let nonce=0;nonce<1000000000&&performance.now()<until;nonce++){const hash=new DataView(await crypto.subtle.digest('SHA-256',encoder.encode(data.challenge+':'+nonce)));if(hash.getUint32(0)<2**(32-data.difficulty)){postMessage({challenge:data.challenge,nonce});return;}}postMessage({error:'exhausted'});}catch{postMessage({error:'unsupported'});}};`;
const script=`(async()=>{
 const guidance=document.querySelector('#browser-guidance');if(guidance)guidance.hidden=true;
 const staticGuidance=document.querySelector('#browser-static-guidance');if(staticGuidance)staticGuidance.hidden=true;
 document.querySelector('div').hidden=false;
 let worker,timer,controller,finished=false;
 const stop=()=>{clearTimeout(timer);if(worker)worker.terminate();if(controller)controller.abort();};
 const fail=(browser=false)=>{if(finished)return;finished=true;stop();if(guidance)guidance.hidden=false;document.querySelector('p').innerHTML=browser?'This browser check could not finish. Try another browser, update it and check that JavaScript is allowed. / <span lang="es">No se pudo completar la comprobación. Prueba con otro navegador, actualízalo y comprueba que JavaScript esté permitido.</span>':'Please reload to try again. / <span lang="es">Vuelve a cargar para intentarlo de nuevo.</span>';};
 try{
  timer=setTimeout(()=>fail(true),30000);
  try{controller=new AbortController();}catch{fail(true);return;}
  const challenge=await(await fetch('/_cloud/challenge',{signal:controller.signal})).json();if(finished)return;
  try{worker=new Worker('/_cloud/worker.js');}catch{fail(true);return;}
  worker.onmessage=async({data})=>{if(finished)return;if(data&&data.error){fail(true);return;}try{worker.terminate();const reply=await fetch('/_cloud/solve',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal:controller.signal});if(finished)return;if(!reply.ok)throw Error();finished=true;stop();location.replace('/public/availability');}catch{fail();}};
  worker.onerror=()=>fail(true);worker.postMessage(challenge);
 }catch{fail();}
})();`;
const rejectionText:Record<number,[string,string]>={
 421:['This venue link is unavailable. Check the original venue link and open it again.','Este enlace del local no está disponible. Comprueba el enlace original del local y ábrelo de nuevo.'],
 429:['Too many requests. Wait a minute, then try the venue’s public page again.','Demasiadas solicitudes. Espera un minuto y vuelve a abrir la página pública del local.'],
 413:['This request is too large or uses an unsupported connection. Open the venue’s public page.','Esta solicitud es demasiado grande o usa una conexión no admitida. Abre la página pública del local.'],
 404:['This page was not found. Open the venue’s public page.','Esta página no existe. Abre la página pública del local.'],
 405:['This request is not supported. Open the venue’s public page.','Esta solicitud no está admitida. Abre la página pública del local.'],
 400:['This request could not be completed. Check the venue link and try again.','Esta solicitud no se pudo completar. Comprueba el enlace del local e inténtalo de nuevo.'],
 403:['The browser check was not accepted. Open the venue’s public page to start again.','No se aceptó la comprobación del navegador. Abre la página pública del local para empezar de nuevo.'],
};
const menuRefusals:Record<number,[string,string]>={
 404:['This menu is unavailable.','Esta carta no está disponible.'],
 429:['Too many requests. Wait a moment and try again.','Demasiadas solicitudes. Espera un momento y vuelve a intentarlo.'],
 503:['Try again shortly.','Inténtalo de nuevo en unos instantes.'],
};
const availabilityPaths=['/public/availability','/_cloud/challenge','/_cloud/solve','/_cloud/challenge.js','/_cloud/worker.js'];
const menuPage=/^\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\/[A-Za-z0-9-]+)?$/;
const language=/^[a-z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/;
function collectionPage(target:string){
 const page=target.split('?',1)[0]!;
 if(page==='/')return true;
 const parts=page.slice(1).split('/');
 if(language.test(parts[0]!))parts.shift();
 return !parts.length||parts.length<=2&&['order','pedir','demanar'].includes(parts[0]!);
}
const pageWord=/^[a-z]{4,63}$/;
const dishPage=/^(\/[^/]+\/[^/]+(?:\/[^/]+)?)\/dish\/([^/]+)$/;
function matchesPage(path:string):boolean{
 const dish=dishPage.exec(path);
 if(dish&&!isUuid(dish[2]))return false;
 const page=dish?.[1]??path;
 if(menuPage.test(page))return true;
 const [,locale,word,name,extra]=page.split('/');
 if(!page.startsWith('/')||!locale||!language.test(locale)||extra!==undefined)return false;
 if(word===undefined)return true;
 return pageWord.test(word)&&(name===undefined||menuPage.test('/'+name));
}
const menuAsset=/^\/_customer-menu\/(?:assets\/(?!\.{1,2}$)[A-Za-z0-9._-]+|favicon\.(?:ico|svg)|apple-touch-icon\.png|fonts\/[a-f0-9]{64}\.woff2)$/;
const menuPhoto=/^\/_customer-menu\/photos\/(v[12])\/[a-f0-9]{64}\.(?:jpg|png|webp)\/(square|display|preview|till)\/(?:0|[1-9]\d*)-(?:0|[1-9]\d*)-(?:0|[1-9]\d*)\.webp$/;
function matchGuestMenu(target:string):MenuKind|undefined{
 const query=target.indexOf('?');
 const path=query===-1?target:target.slice(0,query);
 if(path==='/'||matchesPage(path))return 'page';
 if(query!==-1)return;
 if(menuAsset.test(path))return 'asset';
 const photo=menuPhoto.exec(path);
 if(photo&&(photo[1]==='v2')===(photo[2]==='till'))return 'asset';
}
export function isGuestPageRedirect(location:string):boolean{
 return !location.includes('?')&&!availabilityPaths.includes(location)&&matchGuestMenu(location)==='page';
}
const productionReservedPaths=new Set([
 'api','management-api','setup-api','setup-assets','recovery-api','locked-api','print-api','webhooks','health','help',
 'legal','media','public','handover','carry-on','restore-clock','setup','app','pos','till','assets',
]);
function matchProductionGuestMenu(target:string):MenuKind|undefined{
 const [,first='',second='']=target.split('?',1)[0]!.split('/',3);
 if(productionReservedPaths.has(first)||language.test(first)&&productionReservedPaths.has(second))return;
 return matchGuestMenu(target);
}
/** The menu page a public path belongs to, without the dish. Undefined when the path is not a menu's. */
export function menuPagePath(path:string):string|undefined{
 return matchProductionGuestMenu(path)==='page'?dishPage.exec(path)?.[1]??path:undefined;
}
async function authorizeGuestMenu(path:string,signal:AbortSignal):Promise<boolean>{
 const response=await fetch(`http://${guestMenuAuthority.host}:${guestMenuAuthority.port}/guest-menu/${path}`,{
  method:'GET',redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(2000)]),
 });
 await response.body?.cancel();
 if(response.status===204)return true;
 if(response.status===404)return false;
 throw new Error('guest_menu_authority_unavailable');
}
export function gatewayGuestMenu(env:NodeJS.ProcessEnv,metered:boolean):MenuForward<{venueId:string;installationId?:string;publicHostnames?:string[]}>|undefined{
 if(gatewayProductionGuestMenu(env,metered))return {port:8443,match:matchProductionGuestMenu,
  authorize:async({venueId,installationId,publicHostnames},signal,publicHostname=publicHostnames?.[0])=>{
   if(!isUuid(installationId))return false;
   const cellId=env.GATEWAY_CELL_ID;
   if(cellId===undefined)return authorizeGuestMenu(`${venueId}/${installationId}`,signal);
   return isUuid(cellId)&&isHostname(publicHostname)&&authorizeGuestMenu(`${venueId}/${installationId}/${cellId}/${publicHostname}`,signal);
  }};
 if(gatewayLiveGuestMenu(env,metered))return {port:8443,match:matchGuestMenu,
  authorize:({venueId},signal)=>authorizeGuestMenu(venueId,signal)};
}
const collectionChecksPerMinute=60,defaultCollectionLimit=60,rememberedSubmissions=defaultCollectionLimit;
export function gatewayPublicGateOptions(env:NodeJS.ProcessEnv,metered:boolean){
 const production=env.NODE_ENV==='production';
 if(production&&metered)throw new Error('guest_menu_metering_incompatible');
 const collectionLimit=Number(env.GATEWAY_COLLECTION_LIMIT||defaultCollectionLimit);
 if(!Number.isSafeInteger(collectionLimit)||collectionLimit<1)throw new Error('gateway.invalid_collection_limit');
 return {production,collectionLimit,menu:gatewayGuestMenu(env,metered)};
}
const menuBytes=2*1024*1024;
const publicMenuCache=/^public,\s*max-age=(\d+)(,\s*immutable)?$/i;
interface CachedMenu<R> {
 route:R;status:200|302;headers:Record<string,string>;body:Buffer;
 startedAt:number;age:number;expiresAt:number;
}
/** `next` are the guests already holding a place whose stored copy ran out, so they need the box after all. */
interface MenuSlots {active:number;box:number;next:Set<{page:boolean;sharedRead?:string}>}
type Waiting=Record<MenuKind|'order'|'send',number>;
const waitingPerRoute=300,waitingPerKind=240;
interface Lane {
 perMinute:number;boxPlaces:number;active:number;byHost:Map<string,MenuSlots>;buckets:Map<string,{count:number;until:number}>;
 counters:{forwarded:number;rejected:number;hits:number};
}
const newLane=(perMinute:number,boxPlaces:number):Lane=>({perMinute,boxPlaces,active:0,byHost:new Map(),buckets:new Map(),counters:{forwarded:0,rejected:0,hits:0}});
interface GuestRequest {hostname:string;source:string;lane:Lane;path:string;kind:MenuKind|'order';shareSeconds:number;order?:OrderPath;sent?:Buffer}
function menuHeaders(response:IncomingMessage,kind:GuestRequest['kind'],includeBodyHeaders:boolean,shareSeconds:number):Record<string,string>{
 const headers:Record<string,string>={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
 for(const name of includeBodyHeaders?['content-type','content-language','content-encoding','content-length','vary']:['vary']){
  const value=response.headers[name];
  if(typeof value==='string')headers[name]=value;
 }
 const cache=publicMenuCache.exec(response.headers['cache-control']??'');
 const age=response.headers.age;
 if(cache&&shareSeconds&&(age===undefined||/^\d+$/.test(age))){
  const maxAge=Math.min(Number(cache[1]),shareSeconds);
  headers['Cache-Control']=`public, max-age=${maxAge}${kind==='asset'&&cache[2]?', immutable':''}`;
  if(age!==undefined)headers.Age=age;
 }
 return headers;
}
/** Bind this handler to loopback only, behind HAProxy's overwritten client-IP/SNI headers. */
export function createPublicGate<R extends PublicGateRoute>(options:PublicGateOptions<R>){
 if(options.key.length!==32)throw new Error('invalid_gate_key');
 const difficulty=options.difficulty??16;if(!Number.isInteger(difficulty)||difficulty<8||difficulty>22)throw new Error('invalid_difficulty');
 const now=options.now??Date.now;
 const cacheNow=options.now??(()=>performance.now());
 const collections=new Map<string,{count:number;until:number;ids?:Set<string>}>();
 const bookings:typeof collections=new Map();
 const bookingLane=newLane(1200,2),bookingSendLane=newLane(240,2);
 const collectionChecks=new Map<string,{count:number;until:number}>();
 const buckets=new Map<string,{count:number;until:number}>();
 const menuLane=newLane(1200,4),orderLane=newLane(1200,2),sendLane=newLane(240,2);
 const menuCache=new Map<string,CachedMenu<R>>();
 const orderFetches=new Set<string>();
 /** For each route, how many requests of each kind wait for a place. A replaced box has a new route, so its guests start a new line. */
 const waiting=new Map<string,Waiting>();
 // Only outstanding reads need ordering. A newer answer retires older reads for its venue.
 const pendingPages=new Set<{venue:string}>();
 const contacts=options.contacts??new VenueContacts();
 const silentRoutes=new Map<string,R>();
 let menuCacheBytes=0;
 let active=0;
 const counters={challenged:0,rejected:0,forwarded:0,unavailable:0};
 function removeCachedMenu(key:string){
  const entry=menuCache.get(key);
  if(entry){menuCacheBytes-=entry.body.length;menuCache.delete(key);}
 }
 function storeMenu(key:string,entry:CachedMenu<R>){
  const time=cacheNow();
  if(entry.expiresAt<=time)return;
  for(const [key,cached] of menuCache)if(cached.expiresAt<=time)removeCachedMenu(key);
  removeCachedMenu(key);
  while(menuCache.size>=256||menuCacheBytes+entry.body.length>32*1024*1024)removeCachedMenu(menuCache.keys().next().value!);
  menuCache.set(key,entry);menuCacheBytes+=entry.body.length;
 }
 const contactKey=(route:R)=>route.venueId??route.publicHostnames[0]!;
 /** Milliseconds until this source is admitted; 0 admits it now. */
 function admissionWait(counts:typeof collections,source:string,limit:number,duration=60000,id?:string):number{
  const time=now();
  for(const [key,b]of counts)if(b.until<=time)counts.delete(key);
  let bucket=counts.get(source);
  if(!bucket){
   if(counts.size>=4096)return counts===collections||counts===bookings?0:duration;
   bucket={count:0,until:time+duration};counts.set(source,bucket);
  }
  if(id){
   if(bucket.ids?.has(id))return 0;
   if(bucket.count<limit&&(bucket.ids?.size??0)<rememberedSubmissions)(bucket.ids??=new Set()).add(id);
  }
  return ++bucket.count<=limit?0:bucket.until-time;
 }
 async function forwardMenu(menu:MenuForward<R>,route:R,{hostname,source,lane,path,kind,shareSeconds,order,sent}:GuestRequest,req:IncomingMessage,res:ServerResponse,refuse:(status:number,retryAfter?:number)=>void){
  const visitor=new AbortController(),host=route.publicHostnames[0]!,venue=contactKey(route),lineKey=JSON.stringify(route),root=path.split('?',1)[0]==='/';
  const pageRead={venue};
  const booking=lane===bookingLane||lane===bookingSendLane;
  const cacheKey=!booking&&req.method==='GET'&&!path.includes('?')?JSON.stringify([host,path]):undefined;
  const sharedRead=cacheKey!==undefined&&order&&shareSeconds>0?JSON.stringify([route,path]):undefined;
  const close=()=>{if(!res.writableFinished)visitor.abort();};
  res.once('close',close);
  let signal=AbortSignal.any([visitor.signal,AbortSignal.timeout(10000)]);
  const current=()=>options.routes().some(candidate=>isDeepStrictEqual(candidate,route));
  async function authorized(){
   signal.throwIfAborted();
   let abort!:()=>void;
   const cancelled=new Promise<never>((_resolve,reject)=>{
    abort=()=>reject(signal.reason);
    signal.addEventListener('abort',abort,{once:true});
   });
   // This gate owns the slot even if its authority reader fails to settle on cancellation.
   try{
    const allowed=await Promise.race([menu.authorize(route,signal,hostname),cancelled]);
    if(!allowed){
     const generated=route.publicHostnames.at(-1)!;
     if(hostname!==generated){
      // A failure checking shared contact details cannot undo the refusal for this address.
      try{if(await Promise.race([menu.authorize(route,signal,generated),cancelled]))return false;}
      catch{return false;}
     }
     contacts.drop(venue);
     for(const read of pendingPages)if(read.venue===venue)pendingPages.delete(read);
    }
    return allowed;
   }
   finally{signal.removeEventListener('abort',abort);}
  }
  let slots:MenuSlots|undefined,boxReserved=false,fetching=false,upstream:IncomingMessage|undefined;
  const unanswered=(error:unknown):never=>{if(!visitor.signal.aborted)silentRoutes.set(venue,route);throw error;};
  const releaseBox=()=>{if(boxReserved){boxReserved=false;slots!.box--;}};
  const endFetch=()=>{if(fetching){fetching=false;orderFetches.delete(sharedRead!);}};
  const sort=sent?'send':kind,self={page:kind==='page',sharedRead};
  let line:Waiting|undefined;
  const leaveLine=()=>{
   if(!line)return;
   line[sort]--;line=undefined;
   if(!Object.values(waiting.get(lineKey)!).some(Boolean))waiting.delete(lineKey);
  };
  try{
   // Cloud's own readiness check, a HEAD, gives up after 5 seconds, box time included.
   const deadline=performance.now()+(kind==='asset'||sent?5000:req.method==='HEAD'?1000:3000);
   // A silent box holds each place for 5 seconds, so after an unanswered request a full venue most likely means the box is gone, not that guests ask too much.
   const noPlace=()=>refuse(isDeepStrictEqual(silentRoutes.get(venue),route)&&(kind==='page'||order?.api===false)?503:429);
   const beingFetched=(read?:string)=>read!==undefined&&orderFetches.has(read);
   const boxAvailable=()=>{
    const venueSlots=lane.byHost.get(host),holding=venueSlots?.next.has(self);
    if((venueSlots?.box??0)>=lane.boxPlaces||beingFetched(sharedRead))return false;
    // Guests who hold a place go before those who wait for one, and pages before photos. Whoever waits for another guest's copy needs no place.
    for(const other of venueSlots?.next??[])
     if(other!==self&&(!holding||kind==='asset'&&other.page)&&!beingFetched(other.sharedRead))return false;
    return holding||kind!=='asset'||!waiting.get(lineKey)?.page;
   };
   const stored=()=>{
    const candidate=cacheKey===undefined?undefined:menuCache.get(cacheKey);
    return candidate&&candidate.expiresAt>cacheNow()&&isDeepStrictEqual(candidate.route,route)?candidate:undefined;
   };
   let cached:CachedMenu<R>|undefined;
   while(true){
    if(lane.active<16&&(lane.byHost.get(host)?.active??0)<8){
     cached=stored();
     if(cached||boxAvailable())break;
    }
    if(!line){
     const found=waiting.get(lineKey)??{page:0,asset:0,order:0,send:0};
     if(found[sort]>=waitingPerKind||Object.values(found).reduce((a,b)=>a+b)>=waitingPerRoute){noPlace();return;}
     waiting.set(lineKey,found);line=found;line[sort]++;
    }
    if(performance.now()>=deadline){noPlace();return;}
    await wait(20,undefined,{signal});
   }
   leaveLine();
   slots=lane.byHost.get(host)??{active:0,box:0,next:new Set()};
   lane.byHost.set(host,slots);
   lane.active++;slots.active++;
   while(cached){
    if(!current()||!await authorized()||!current()){refuse(404);return;}
    signal.throwIfAborted();
    const time=cacheNow();
    if(cached.expiresAt>time){
     lane.counters.hits++;
     const age=cached.age+Math.floor(Math.max(0,time-cached.startedAt)/1000);
     res.writeHead(cached.status,{...cached.headers,Age:String(age)});
     await pipeline([cached.body],res,{signal});
     return;
    }
    // Eligibility can consume the remaining freshness. Fall through using the original slot deadline.
    cached=undefined;
    slots.next.add(self);
    while(true){
     if(sharedRead!==undefined)cached=stored();
     if(cached||boxAvailable())break;
     if(performance.now()>=deadline){noPlace();return;}
     await wait(20,undefined,{signal});
    }
    slots.next.delete(self);
   }
   slots.box++;boxReserved=true;
   if(sharedRead!==undefined){orderFetches.add(sharedRead);fetching=true;}
   if(!current()||!await authorized()||!current()){refuse(404);return;}
   if(sent&&path===bookingCreate){
    const id=submissionKey(sent,venue,true);
    const wait=admissionWait(bookings,source,defaultCollectionLimit,600000,id||undefined);
    if(wait){refuse(429,Math.ceil(wait/1000));return;}
   }
   if(sent&&order?.path==='/_order/api/orders'){
    const id=submissionKey(sent,venue,false);
    const limit=options.collectionLimit??defaultCollectionLimit;
    const wait=id===false?0:admissionWait(collections,source,limit,600000,id);
    if(wait){
     if(collections.get(source)!.count===limit+1)console.error('gateway.collection_limit_reached');
     if(reportableCollection(sent))options.warn?.(route,'orders-'+limit);
     refuse(429,Math.ceil(wait/1000));return;
    }
   }
   if(sent&&order?.path==='/_order/api/check'&&namesCollection(sent)){
    const wait=admissionWait(collectionChecks,source,collectionChecksPerMinute);
    if(wait){
     if(collectionChecks.has(source)&&reportableCollection(sent))options.warn?.(route,'checks');
     refuse(429,Math.ceil(wait/1000));return;
    }
   }
   lane.counters.forwarded++;
   // The box may act on a send from here, so neither the phone leaving nor the time already waited may cut it off.
   if(sent)signal=AbortSignal.timeout(10000);
   if(!booking&&(kind==='page'||order?.api===false))pendingPages.add(pageRead);
   const startedAt=cacheNow();
   upstream=await new Promise<IncomingMessage>((resolve,reject)=>{
    const headers:Record<string,string>={host:route.staffHostname};
    if(req.headers.accept)headers.accept=req.headers.accept;
    if(req.headers['accept-language'])headers['accept-language']=req.headers['accept-language'];
    if(order?.sendsPass&&req.headers.authorization&&(!booking||/^Bearer [A-Za-z0-9._-]+$/i.test(req.headers.authorization)))headers.authorization=req.headers.authorization;
    if(sent)Object.assign(headers,{'content-type':req.headers['content-type'],origin:req.headers.origin});
    const outbound=request({host:route.address,port:menu.port,servername:route.staffHostname,ca:options.ca,
     method:req.method,path,headers,timeout:5000,signal,agent:false},response=>{
      // A menu's body stays paused during the second authority read.
      response.on('error',()=>{});resolve(response);
     });
    outbound.once('timeout',()=>outbound.destroy(new Error('menu_upstream_timeout')));
    outbound.once('error',reject);
    // A TLS peer can end the HTTP exchange with an upgrade and never produce a response event.
    outbound.once('close',()=>reject(new Error('menu_upstream_closed')));
    outbound.end(sent);
   }).catch(unanswered);
   const status=upstream.statusCode??0,oversized=Number(upstream.headers['content-length']??0)>menuBytes;
   async function* bounded(chunks:AsyncIterable<Buffer>,kept?:Buffer[]){
    let bytes=0;
    for await(const chunk of chunks){
     bytes+=chunk.length;
     if(bytes>menuBytes)throw new Error('menu_response_limit');
     kept?.push(chunk);
     yield chunk;
    }
   }
   let boxRefusal=order!==undefined&&status>=400&&status<500&&jsonType.test(upstream.headers['content-type']??'');
   let body:Buffer|undefined;
   const created=path===bookingCreate&&status===201;
   if(order&&(status===200||created||boxRefusal)&&!oversized){
    // A read's sharing is checked after the whole reply is here, so nothing goes out if it stopped meanwhile.
    const chunks:Buffer[]=[];
    try{for await(const _chunk of bounded(upstream,chunks));}
    catch(error){if(error instanceof Error&&error.message==='menu_response_limit')throw error;unanswered(error);}
    body=Buffer.concat(chunks);
    releaseBox();
    if(boxRefusal&&req.method!=='HEAD')try{JSON.parse(body.toString());}catch{boxRefusal=false;}
   }
   silentRoutes.delete(venue);
   // Refusing now would deny a send the box has already taken.
   if(!sent&&(!await authorized()||!current())){refuse(404);return;}
   const flag=upstream.headers['x-waitron-collection'];
   if((status===302||status===404)&&pendingPages.has(pageRead)&&flag!==undefined&&!body&&!upstream.complete){
    try{for await(const _chunk of bounded(upstream));}
    catch{pendingPages.delete(pageRead);}
   }
   const learnPage=(redirect?:boolean)=>{
    if(!pendingPages.has(pageRead)||!current()||signal.aborted)return;
    if(flag==='1'||flag==='0')contacts.setTakesCollection(venue,flag==='1',upstream!.headers['x-waitron-collection-phone']);
    else if(flag===undefined&&root&&redirect!==undefined)contacts.setTakesCollection(venue,redirect);
    else return;
    for(const read of pendingPages){
     if(read===pageRead)break;
     if(read.venue===venue)pendingPages.delete(read);
    }
   };
   if(status===404)learnPage();
   if(!boxRefusal&&(status===404||status===429)){refuse(status);return;}
   const headers=menuHeaders(upstream,kind,status!==302,boxRefusal?0:shareSeconds);
   if(order&&!order.api)headers['Content-Security-Policy']=String(upstream.headers['content-security-policy']||orderPagePolicy);
   else if(kind==='page'&&upstream.headers['content-security-policy'])
    headers['Content-Security-Policy']=String(upstream.headers['content-security-policy']);
   const retryAfter=upstream.headers['retry-after'];
   if(boxRefusal&&retryAfter)headers['Retry-After']=retryAfter;
   const maxAge=publicMenuCache.exec(headers['Cache-Control']!);
   const age=Number(headers.Age??0);
   const expiresAt=startedAt+1000*(Math.min(60,Number(maxAge?.[1]??0))-age);
   const canStore=cacheKey!==undefined&&expiresAt>cacheNow()&&upstream.headers.vary===undefined&&upstream.headers['set-cookie']===undefined;
   if(status===302&&kind==='page'){
    const location=upstream.headers.location;
    const toCollection=location===orderCollectionPath&&root;
    if(location&&(toCollection||isGuestPageRedirect(location)&&menu.match(location)==='page')){
     learnPage(toCollection);
     signal.throwIfAborted();
     headers.Location=location;
     res.writeHead(302,headers);
     res.end();
     if(canStore&&upstream.complete&&upstream.readableLength===0)
      storeMenu(cacheKey,{route,status:302,headers,body:Buffer.alloc(0),startedAt,age,expiresAt});
     return;
    }
   }
   if((!body&&upstream.destroyed)||(status!==200&&!created&&!boxRefusal)||oversized){refuse(503);return;}
   if(body&&status===200&&path.startsWith(bookingPlace))contacts.learn(venue,'booking',body);
   if(body&&status===200&&path.startsWith(orderLivePath))contacts.learn(venue,path===orderLivePath+'collect',body);
   signal.throwIfAborted();
   if(body){
    if(status===200)learnPage();
    // Stored before it is sent, so a slow phone holds nobody else up.
    if(canStore)storeMenu(cacheKey,{route,status:200,headers,body,startedAt,age,expiresAt});
    endFetch();
    res.writeHead(status,headers);
    await pipeline([body],res,{signal});
    return;
   }
   const chunksToStore:Buffer[]=[];
   res.writeHead(200,headers);
   await pipeline(upstream,chunks=>bounded(chunks,canStore?chunksToStore:undefined),res,{signal});
   learnPage(false);
   if(canStore&&current())
    storeMenu(cacheKey,{route,status:200,headers,body:Buffer.concat(chunksToStore),startedAt,age,expiresAt});
  }catch{
   if(!res.destroyed&&!res.headersSent)refuse(503);
   else if(!res.writableFinished)res.destroy();
  }finally{
   pendingPages.delete(pageRead);
   leaveLine();slots?.next.delete(self);
   upstream?.destroy();res.off('close',close);endFetch();
   if(slots){
    releaseBox();
    lane.active--;
    if(--slots.active===0)lane.byHost.delete(host);
   }
  }
 }
 function token(purpose:string,host:string,ip:string,lifetime:number){const payload=Buffer.from(JSON.stringify([purpose,host,ip,now()+lifetime,randomBytes(16).toString('base64url')])).toString('base64url');return payload+'.'+createHmac('sha256',options.key).update(payload).digest('base64url');}
 function valid(value:string,purpose:string,host:string,ip:string){
  try{if(value.length>1024)return false;const parts=value.split('.');if(parts.length!==2)return false;const [payload,signature]=parts as [string,string];const expected=createHmac('sha256',options.key).update(payload).digest();const received=Buffer.from(signature,'base64url');if(received.length!==32||received.toString('base64url')!==signature||!timingSafeEqual(received,expected))return false;
   const bytes=Buffer.from(payload,'base64url');if(bytes.toString('base64url')!==payload)return false;const claims=JSON.parse(bytes.toString());return Array.isArray(claims)&&claims.length===5&&claims[0]===purpose&&claims[1]===host&&claims[2]===ip&&Number.isSafeInteger(claims[3])&&claims[3]>now();
  }catch{return false;}
 }
 async function handle(req:IncomingMessage,res:ServerResponse){
  const reply=(status:number,body='',type='text/plain; charset=utf-8',headers:Record<string,string>={},menu=false)=>{
   const mode=req.headers['sec-fetch-mode'];
   const navigation=mode==='navigate'||(mode===undefined&&(req.headers.accept??'').split(',').some(value=>value.trim().split(';')[0]==='text/html'));
   const bookingPage=menu&&isBookingPath(req.url??'');
   const text=bookingPage&&status===404?['This page is unavailable.','Esta página no está disponible.']:(menu?menuRefusals[status]:undefined)??rejectionText[status];
   if(!body&&navigation&&text){
    const [en,es]=text;
    body=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>Unable to open page / No se pudo abrir la página</title></head><body><main><h1>Unable to open page / <span lang="es">No se pudo abrir la página</span></h1><p>${en}</p><p><span lang="es">${es}</span></p>${menu||status===421?'':'<a href="/public/availability">Open public page / <span lang="es">Abrir página pública</span></a>'}</main></body></html>`;
    type='text/html; charset=utf-8';
   }
   const policy=menu?`default-src 'none'; ${bookingPage||req.url?.startsWith('/_order/')?"frame-ancestors 'none'; ":''}base-uri 'none'`:
    "default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'";
   res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':policy,...headers});res.end(body);
  };
  try{
   const ip=req.headers['x-waitron-client-ip'],sni=req.headers['x-waitron-sni'],host=req.headers.host?.split(':')[0];
   if(typeof ip!=='string'||!isIP(ip)||typeof sni!=='string'||host!==sni||![sni,sni+':443'].includes(req.headers.host??'')){counters.rejected++;reply(421);return;}
   const route=options.routes().find(r=>r.publicHostnames.includes(host));
   const path=req.url??'',availability=availabilityPaths.includes(path),menu=options.menu;
   const booking=menu&&isBookingPath(path);
   const order=menu&&(booking?matchBookingPath(path):matchOrderPath(path));
   const bookingCard=booking&&(path.startsWith('/_book/b/')?'private':'new');
   if(!route){
    counters.rejected++;
    if(options.production&&menu&&options.retryName?.(host)){
     const headers={'Retry-After':'1'};
     if(order?.api||path.startsWith('/_book/api/')){reply(503,JSON.stringify({error:{code:orderRefusals[503],params:{}}}),'application/json',headers);return;}
     if((req.method==='GET'||req.method==='HEAD')&&(order||booking||menuPagePath(path))){
      const language=req.headers['accept-language'];
      const page=order||booking?venueUnreachable(undefined,language,bookingCard):menuUnreachable(language);
      reply(503,page.body,page.type,{...page.headers,...headers});return;
     }
    }
    reply(421);return;
   }
   if(booking&&!order){
    counters.rejected++;
    if(path.startsWith('/_book/api/'))reply(404,JSON.stringify({error:{code:'booking.not_offered',params:{}}}),'application/json');
    else reply(404,undefined,undefined,{},true);
    return;
   }
   // A query must never turn a Cloud endpoint into a menu route.
   const kind=order?'order':menu&&!availabilityPaths.includes(path.split('?',1)[0]!)&&path.startsWith('/')&&!path.startsWith('//')?menu.match(path):undefined;
   const source=sourceBucket(ip);
   if(menu&&kind){
    const lane=booking?(order?.send?bookingSendLane:bookingLane):order?.send?sendLane:order?orderLane:menuLane;
    const refuse=(status:number,retryAfter=1)=>{
     lane.counters.rejected++;
     const headers:Record<string,string>=status===503||(order&&status===429)?{'Retry-After':String(retryAfter)}:{};
     if(order?.api)reply(status,JSON.stringify({error:{code:booking&&status===404?'booking.not_offered':orderRefusals[status],params:{}}}),'application/json',headers);
     else{
      const contact=status===503?contacts.get(contactKey(route)):undefined;
      if(status===503&&(order||kind==='page')){
       const language=req.headers['accept-language'];
       const signalled=contact?.collectionPhone!==undefined;
       const collection=signalled?(order?!order.path.startsWith('/_order/t/'):collectionPage(path)):path.split('?',1)[0]==='/';
       const details=signalled&&collection?{name:contact.collectionName??null,phone:contact.collectionPhone}:contact;
       const showCall=signalled?contact.collectionPhone:contact?.takesCollection;
       const page=booking?venueUnreachable({name:contact?.bookingName??null,phone:contact?.bookingPhone??null},language,bookingCard):
        order||collection&&showCall?venueUnreachable(details,language):menuUnreachable(language);
       reply(503,page.body,page.type,{...page.headers,...headers});
      }else reply(status,undefined,undefined,headers,true);
     }
    };
    const busyFor=admissionWait(lane.buckets,source,lane.perMinute);
    const badMethod=order?.send?req.method!=='POST':req.method!=='GET'&&(req.method!=='HEAD'||booking||order?.api);
    const length=req.headers['content-length'];
    const badBody=req.headers.upgrade||req.headers['transfer-encoding']||(order?.send?Number(length??Infinity)>orderBodyBytes:Number(length??0)!==0);
    if(busyFor){
     if(!booking&&!order?.send&&req.method==='GET'&&!badMethod&&!badBody&&lane.buckets.has(source))options.warn?.(route,order?'ordering':'menus');
     refuse(429,Math.ceil(busyFor/1000));return;
    }
    if(badMethod){refuse(405);return;}
    if(order?.send&&req.headers.origin!==`https://${host}`){refuse(403);return;}
    if(order?.send&&!jsonType.test(req.headers['content-type']??'')){refuse(400);return;}
    if(badBody){refuse(413);return;}
    // Read before waiting for a place, so a slow phone holds none.
    const sent=order?.send?await buffer(req):undefined;
    await forwardMenu(menu,route,{hostname:host,source,lane,path:order?.path??path,kind,shareSeconds:order?.shareSeconds??(kind==='asset'?31536000:60),order,sent},req,res,refuse);return;
   }
   if(options.production){counters.rejected++;reply(404,undefined,undefined,{},true);return;}
   if(admissionWait(buckets,source,120)){counters.rejected++;reply(429);return;}
   if(req.headers.upgrade||Number(req.headers['content-length']??0)>2048){counters.rejected++;reply(413);return;}
   if(!availability){counters.rejected++;reply(404);return;}
   if(req.method!==(path==='/_cloud/solve'?'POST':'GET')){counters.rejected++;reply(405);return;}
   if(path==='/_cloud/challenge.js'){reply(200,script,'application/javascript');return;}
   if(path==='/_cloud/worker.js'){reply(200,worker,'application/javascript');return;}
   if(path==='/_cloud/challenge'){reply(200,JSON.stringify({challenge:token('challenge',host!,ip,120000),difficulty}),'application/json');return;}
   if(path==='/_cloud/solve'){
    let body='';for await(const chunk of req){body+=chunk.toString();if(Buffer.byteLength(body)>2048){counters.rejected++;reply(413);return;}}
    let value;try{value=JSON.parse(body);}catch{reply(400);return;}
    if(!value||Object.keys(value).sort().join(',')!=='challenge,nonce'||typeof value.challenge!=='string'||!Number.isSafeInteger(value.nonce)||value.nonce<0||value.nonce>=1000000000
     ||!valid(value.challenge,'challenge',host!,ip)||createHash('sha256').update(`${value.challenge}:${value.nonce}`).digest().readUInt32BE(0)>=2**(32-difficulty)){counters.rejected++;reply(403);return;}
    res.setHeader('Set-Cookie',`__Host-waitron-public=${token('access',host!,ip,300000)}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=300`);reply(204);return;
   }
   const cookies=(req.headers.cookie??'').split(';').map(s=>s.trim()).filter(s=>s.startsWith('__Host-waitron-public='));
   if(cookies.length!==1||!valid(cookies[0]!.slice('__Host-waitron-public='.length),'access',host!,ip)){
    counters.challenged++;reply(403,'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><title>Checking your browser / Comprobando tu navegador</title><body><main><h1>Checking your browser / <span lang="es">Comprobando tu navegador</span></h1><div hidden role="status"><p>Please wait a moment. / <span lang="es">Espera un momento.</span></p></div><p id="browser-guidance"><a href="/public/availability">Reload page / <span lang="es">Volver a cargar</span></a><span id="browser-static-guidance"><br>Allow JavaScript or try another browser to open this page. / <span lang="es">Permite JavaScript o prueba con otro navegador para abrir esta página.</span></span></p><script src="/_cloud/challenge.js" defer></script></main></body></html>','text/html; charset=utf-8');return;
   }
   if(active>=64){counters.rejected++;reply(429);return;}active++;counters.forwarded++;
   let complete:((category:ForwardCause|null,observedAt:number)=>void)|undefined;
   try{const observer=options.beginForward?.(route,now());if(typeof observer==='function')complete=observer;else void Promise.resolve(observer).catch(()=>{});}catch{}
   let cancelled=false,observed=false,category:ForwardCause='forward_internal';
   const observe=(outcome:ForwardCause|null)=>{if(cancelled||observed)return;observed=true;try{void Promise.resolve(complete?.(outcome,now())).catch(()=>{});}catch{}};
   try{
    const result=await new Promise<{status:number|undefined;body:Buffer}>((resolve,reject)=>{
     const upstream=request({host:route.address,port:route.port,servername:route.staffHostname,ca:options.ca,method:'GET',path:'/public/availability',headers:{host:route.staffHostname,accept:'application/json'},timeout:5000,agent:false},response=>{
      const chunks:Buffer[]=[];let size=0;response.on('data',(chunk:Buffer)=>{size+=chunk.length;if(size>65536){category='upstream_response_limit';upstream.destroy(new Error('response_limit'));return;}chunks.push(chunk);});
      response.on('error',reject);response.on('aborted',()=>reject(new Error('upstream_aborted')));
      response.on('close',()=>{if(!response.complete)reject(new Error('upstream_closed'));});
      response.on('end',()=>resolve({status:response.statusCode,body:Buffer.concat(chunks)}));
     });
     category='upstream_transport';
     upstream.on('timeout',()=>{category='upstream_timeout';upstream.destroy(new Error('upstream_timeout'));});upstream.on('error',reject);
     // A visitor disconnect establishes no venue fault, including subsequent socket errors.
     const cancel=()=>{if(!res.writableEnded){cancelled=true;upstream.destroy(new Error('client_closed'));}};
     res.once('close',cancel);upstream.once('close',()=>res.off('close',cancel));upstream.end();
    });
    if(result.status!==200){category=result.status===undefined?'forward_internal':'upstream_non_200';throw new Error('unavailable');}
    observe(null);reply(200,result.body.toString(),'application/json');
   }catch{observe(category);counters.unavailable++;const unavailable=publicUnavailable(req.headers.accept,req.headers['accept-language']);reply(503,unavailable.body,unavailable.type,unavailable.headers);}
   finally{active--;}
  }catch{if(!res.headersSent)reply(400);else res.destroy();}
 }
 const laneStats=(lane:Lane)=>({...lane.counters,active:lane.active,buckets:lane.buckets.size});
 return {handle:(req:IncomingMessage,res:ServerResponse)=>{void handle(req,res);},stats:()=>({...counters,active,buckets:buckets.size,...(options.menu?{menu:laneStats(menuLane),order:laneStats(orderLane),send:laneStats(sendLane),booking:laneStats(bookingLane),bookingSend:laneStats(bookingSendLane)}:{})})};
}
