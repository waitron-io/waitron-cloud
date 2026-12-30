import {createServer} from 'node:http';
import {type GatewayRoute} from './manifest.ts';
import {createHash} from 'node:crypto';

const style=`:root{color-scheme:light dark;font-family:system-ui,sans-serif;color:#111827;background:#f7f8fa}*{box-sizing:border-box}body{margin:0;min-height:100svh;background:#f7f8fa;display:grid;place-items:center;padding:24px}main{width:100%;max-width:480px;padding:32px;border:1px solid #d1d5db;border-radius:16px;background:#fff}h1{font-size:clamp(1.5rem,5vw,2rem);line-height:1.2;margin:0 0 16px;overflow-wrap:anywhere;text-wrap:balance}h2{font-size:1.25rem;font-weight:600;margin:0 0 8px}p{line-height:1.6;margin:0 0 24px;color:#4b5563}main>:last-child{margin-bottom:0}a{display:inline-block;padding:12px 20px;background:#007392;color:#fff;border-radius:8px;text-decoration:none;font-weight:600;line-height:1.25;text-wrap:balance}h1+a{margin-top:8px}a:hover{background:#09607a}a:focus-visible{outline:2px solid #007392;outline-offset:4px}@media(prefers-color-scheme:dark){:root{color:#f9fafb;background:#111827}body{background:#111827}main{background:#1f2937;border-color:#4b5563}p{color:#d1d5db}a{background:#71cfeb;color:#001016}a:hover{background:#8ae2fd}a:focus-visible{outline-color:#71cfeb}}`;
const policy=`default-src 'none'; style-src 'sha256-${createHash('sha256').update(style).digest('base64')}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`;

function preferences(header:string|undefined){
 return (header??'').split(',').map(part=>{
  const [value,...parameters]=part.trim().toLowerCase().split(';');
  const quality=parameters.map(p=>p.trim()).find(p=>p.startsWith('q='));
  const q=quality===undefined?1:Number(quality.slice(2));
  return {value:value!.trim(),q:Number.isFinite(q)&&q>=0&&q<=1?q:0};
 });
}

const spanish=['es','ca','gl','eu'];
function chosenLocale(language:string|undefined):'en'|'es'{
 return preferences(language).filter(p=>p.q>0).sort((a,b)=>b.q-a.q).map(p=>p.value.split('-')[0]!).map(value=>spanish.includes(value)?'es':value).find(value=>value==='en'||value==='es')??'en';
}
function card(locale:string,title:string,content:string){
 return `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><style>${style}</style></head><body><main><h1>${title}</h1>${content}</main></body></html>`;
}
const escaped=(text:string)=>text.replace(/[&<>"']/g,character=>`&#${character.charCodeAt(0)};`);

export function venueUnreachable(contact:{name:string|null;phone:string|null}|undefined,language:string|undefined,booking:'new'|'private'|false=false){
 const locale=chosenLocale(language),{name=null,phone=null}=contact??{};
 const es=locale==='es';
 const heading=booking==='private'?(es?'Tu reserva':'Your booking'):(es?'Reservar mesa':'Book a table');
 const message=booking==='private'?(es?'Ahora mismo no podemos abrir tu reserva.':"We can't open your booking right now."):
  booking?(es?'Ahora no se aceptan reservas en línea.':'No online bookings right now.'):
  es?'Ahora mismo no podemos aceptar pedidos en línea.':'We can’t take online orders right now.';
 const button=phone?`<a href="tel:${phone.replace(/[^+\d]/g,'')}">${es?'Llamar al':'Call'} ${escaped(phone)}</a>`:'';
 return {body:card(locale,name?escaped(name):booking?heading:message,(booking&&name?`<h2>${heading}</h2>`:'')+(name||booking?`<p>${message}</p>`:'')+button),type:'text/html; charset=utf-8',
  headers:{'Vary':'Accept-Language','Content-Language':locale,'Content-Security-Policy':policy}};
}

// A new navigation loses the table's fragment and can start a different visit.
const reload="document.querySelector('a').onclick=e=>{e.preventDefault();location.reload()}";
const busyPolicy=policy+"; script-src 'sha256-"+createHash('sha256').update(reload).digest('base64')+"'";

export function menuUnreachable(language:string|undefined,busy=false){
 const locale=chosenLocale(language);
 const title=busy?(locale==='es'?'Hay demasiadas personas conectadas ahora mismo.':'Too many people are using this right now.'):locale==='es'?'Ahora mismo no podemos abrir esta carta.':'We can’t open this menu right now.';
 const retry=locale==='es'?'Reintentar':'Try again';
 return {body:card(locale,title,`<a href="">${retry}</a>`+(busy?`<script>${reload}</script>`:'')),type:'text/html; charset=utf-8',
  headers:{'Vary':'Accept-Language','Content-Language':locale,'Content-Security-Policy':busy?busyPolicy:policy}};
}

/** For a name with no current venue, or a page that is missing or withheld. */
export function addressUnavailable(language:string|undefined,knownVenue:boolean){
 const locale=chosenLocale(language);
 const title=knownVenue?(locale==='es'?'Esta página no está disponible.':'This page is unavailable.'):locale==='es'?'Este enlace no está disponible.':'This link is unavailable.';
 return {body:card(locale,title,''),type:'text/html; charset=utf-8',
  headers:{'Vary':'Accept-Language','Content-Language':locale,'Content-Security-Policy':policy}};
}

export function publicUnavailable(accept:string|undefined,language:string|undefined){
 const types=preferences(accept);
 const json=types.find(p=>p.value==='application/json')?.q??types.find(p=>p.value==='application/*')?.q??0;
 const html=types.find(p=>p.value==='text/html')?.q??types.find(p=>p.value==='text/*')?.q??types.find(p=>p.value==='*/*')?.q??0;
 const headers:Record<string,string>={'Retry-After':'30','Vary':'Accept, Accept-Language'};
 if(json>0&&json>=html)return {body:JSON.stringify({error:'venue_unavailable'}),type:'application/json',headers};
 const locale=chosenLocale(language);
 const text=locale==='es'?{title:'Local no disponible',message:'La página de este local no está disponible. Puedes volver a intentarlo.',retry:'Reintentar'}:{title:'Venue unavailable',message:'This venue’s page is unavailable. You can try again.',retry:'Try again'};
 headers['Content-Language']=locale;headers['Content-Security-Policy']=policy;
 return {body:card(locale,text.title,`<p>${text.message}</p><a href="/public/availability">${text.retry}</a>`),type:'text/html; charset=utf-8',headers};
}

export function busyServer(routes:()=>readonly GatewayRoute[],report:(route:GatewayRoute)=>void){
 const server=createServer({maxHeaderSize:8192,requestTimeout:3000,headersTimeout:3000,connectionsCheckingInterval:250},(req,res)=>{
  const host=req.headers.host?.toLowerCase().replace(/:443$/,'');
  const route=host&&routes().find(r=>r.publicHostnames.includes(host));
  const headers={'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cache-Control':'no-store',Connection:'close','Retry-After':'10'};
  if(!route||req.headers['x-waitron-sni']!==host){res.writeHead(404,headers).end();return;}
  // The menu readiness probe treats 429 as inconclusive. It is not a guest.
  if(req.method==='HEAD'){res.writeHead(429,headers).end();return;}
  report(route);
  if(req.url?.startsWith('/_order/api/')||req.url?.startsWith('/_book/api/')){
   res.writeHead(429,{...headers,'Content-Type':'application/json'}).end('{"error":{"code":"limit.reached","params":{}}}');
  }else{
   const page=menuUnreachable(req.headers['accept-language'],true);
   res.writeHead(503,{...headers,...page.headers,'Content-Type':page.type}).end(page.body);
  }
 });
 server.maxConnections=16;
 return server;
}

export function busyReports(cell:string,authority:{host:string;port:number}){
 const reports=new Map<string,{day:string;pending:string;sending:boolean}>();
 async function send(entry:{day:string;pending:string;sending:boolean}){
  if(!entry.pending||entry.sending)return;
  entry.sending=true;
  try{
   const reply=await fetch('http://'+authority.host+':'+authority.port+'/busy/'+entry.pending,{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(2000),
   });
   if(reply.status===204)entry.pending='';
   if(reply.status===404){entry.pending='';entry.day='';}
  }catch{/* Retry on the next gateway tick, outside the guest request. */}
  finally{entry.sending=false;}
 }
 return {
  record(route:GatewayRoute,at=new Date().toISOString(),limit=''){
   const day=at.slice(0,10),key=limit.split('-')[0]!;
   if(reports.get(key)?.day===day)return;
   const pending=[route.venueId,route.installationId,cell,route.publicHostnames[0]!,at].join('/')+(limit?'/'+limit:'');
   reports.set(key,{day,pending,sending:false});
  },
  async flush(){await Promise.all(Array.from(reports.values(),send));},
 };
}
