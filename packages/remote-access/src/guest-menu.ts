import {createServer} from 'node:http';
import {isHostname,isUuid} from './manifest.ts';
import {currentMenuBlock,waitronBlockedSql,type MenuBlockView} from './menu-block.ts';
import {menuPagePath} from './public-gate.ts';
import {Pool,type PoolClient,type PoolConfig} from 'pg';
import {validGatewayLimit,effectiveVenueLevel,type BillingLevel,type TrialView,publicNamesSql} from '@waitron-cloud/registration';
export {guestMenuAuthority} from './config.ts';
export interface GuestMenuView {
 version:1;revision:number;state:'off'|'blocked';
 /** Present while Waitron's own block stands, whatever the owner chose. */
 waitronBlock?:MenuBlockView;
}
export async function guestMenuStatus(client:PoolClient,venueId:string,contactEmail?:string):Promise<GuestMenuView>{
 const row=(await client.query('SELECT revision,state FROM guest_menus WHERE venue_id=$1',[venueId])).rows[0];
 const view={version:1,revision:Number(row?.revision??0)} as const,block=await currentMenuBlock(client,venueId);
 if(!block)return {...view,state:row?.state??'off'};
 const {id:_,venueId:__,liftedAt:___,createdAt,...reasons}=block;
 return {...view,state:'blocked',waitronBlock:{...reasons,since:createdAt,ownerBlocked:row?.state==='blocked',...(contactEmail?{contactEmail}:{})}};
}
export async function setGuestMenuBlocked(client:PoolClient,venueId:string,blocked:boolean,contactEmail?:string):Promise<GuestMenuView>{
 // The parent lock serialises the first block with a concurrent enable on an absent row.
 await client.query('SELECT id FROM venues WHERE id=$1 FOR NO KEY UPDATE',[venueId]);
 if(blocked)await client.query(`INSERT INTO guest_menus(venue_id,revision,state) VALUES($1,1,'blocked')
  ON CONFLICT(venue_id) DO UPDATE SET revision=guest_menus.revision+1,state='blocked' WHERE guest_menus.state<>'blocked'`,[venueId]);
 else await client.query("UPDATE guest_menus SET revision=revision+1,state='off' WHERE venue_id=$1 AND state='blocked'",[venueId]);
 return guestMenuStatus(client,venueId,contactEmail);
}

/** The menu address inside a typed one. Undefined unless the host is a public one in our records, neither the owner nor Waitron blocked its menu, and the path has a menu's shape; whether that menu exists is not checked. */
export async function publicMenuUrl(client:Pick<Pool,'query'>,address:string):Promise<string|undefined>{
 const url=URL.parse(address),path=url?.protocol==='https:'?menuPagePath(url.pathname):undefined;
 if(!path)return;
 const {rows:[host]}=await client.query<{hostname:string}>(`SELECT $1::text AS hostname FROM remote_hostnames h
  JOIN venues v ON v.id=h.venue_id LEFT JOIN guest_menus m ON m.venue_id=v.id
  WHERE h.kind='public' AND $1 = ANY(${publicNamesSql('h')}) AND m.state IS DISTINCT FROM 'blocked' AND NOT ${waitronBlockedSql}`,[url!.hostname]);
 return host&&`https://${host.hostname}${path}`;
}

type GuestMenuRelease={revision:string|null;state:GuestMenuView['state']|null;waitronBlocked:boolean;eligible:boolean};
async function readGuestMenuRelease(client:Pick<Pool,'query'>,venueId:string):Promise<GuestMenuRelease|undefined>{
 // Older billing rows grant access only after the venue enrolls in this billing mode.
 const row=(await client.query<Omit<GuestMenuRelease,'eligible'>&{environment:string;level:BillingLevel;trials:TrialView[];today:string}>(`
  SELECT m.revision,m.state,v.environment,${waitronBlockedSql} AS "waitronBlocked",COALESCE(b.level,'registered') AS level,
   (statement_timestamp() AT TIME ZONE 'UTC')::date::text AS today,
   COALESCE((SELECT jsonb_agg(jsonb_build_object('level',t.level,'startedOn',t.started_on::text,'endsOn',t.ends_on::text,
     'extended',t.extended,'state',t.state)) FROM billing_trials t
     WHERE (t.organisation_id,t.legal_business_id,t.venue_id)=(a.organisation_id,a.legal_business_id,a.venue_id)),'[]'::jsonb) AS trials
  FROM venues v
  LEFT JOIN billing_service_authority a ON (a.organisation_id,a.legal_business_id,a.venue_id)=(v.organisation_id,v.legal_business_id,v.id)
  LEFT JOIN billing_venues b ON (b.organisation_id,b.legal_business_id,b.venue_id)=(a.organisation_id,a.legal_business_id,a.venue_id)
  LEFT JOIN guest_menus m ON m.venue_id=v.id
  WHERE v.id=$1`,[venueId])).rows[0];
 if(!row)return undefined;
 const {revision,state,waitronBlocked,environment,level,trials,today}=row;
 return {revision,state,waitronBlocked,eligible:environment==='test'&&effectiveVenueLevel(level,trials,today)!=='registered'};
}

type NamedTestBox={installationId:string;cellId:string};
export type CustomerMenuCells={production:string;preparation:string};
export const customerGuestMenuVenueSql=`(v.environment='production' OR v.venue_kind='preparation'
 OR (v.venue_kind='demo' AND v.demo_expires_at>statement_timestamp()))`;

async function productionMenuAllowed(pool:Pool,venueId:string,installationId:string,environment:string,
 cellId:string|undefined,hostname:string|undefined,customer:boolean):Promise<boolean>{
 const {rowCount}=await pool.query(`
  SELECT 1 FROM venues v
  JOIN remote_placements p ON p.venue_id=v.id AND p.installation_id=$2
  JOIN remote_cells c ON c.id=p.cell_id
  JOIN installations i ON i.id=p.installation_id AND i.venue_id=v.id
  LEFT JOIN guest_menus m ON m.venue_id=v.id
  WHERE v.id=$1 AND v.environment=$3 AND c.country='ES' AND c.environment=$3
   AND ($4::uuid IS NULL OR c.id=$4)
   AND ($5::text IS NULL OR EXISTS (SELECT 1 FROM remote_hostnames h WHERE h.venue_id=v.id AND h.kind='public' AND $5 = ANY(${publicNamesSql('h')})))
   AND (NOT $6::boolean OR ${customerGuestMenuVenueSql})
   AND i.revoked_at IS NULL AND m.state IS DISTINCT FROM 'blocked' AND NOT ${waitronBlockedSql}`,[venueId,installationId,environment,cellId??null,hostname??null,customer]);
 return rowCount===1;
}

export async function startGuestMenuAuthority(database:PoolConfig,host:string,port:number,production?:string|CustomerMenuCells,namedTestBox?:NamedTestBox,
 busy?:{source:string;notify:(pool:Pool,placement:{venueId:string;installationId:string;cell:string;host:string;limit?:string},at:string)=>Promise<number>}){
 const alerts=busy&&new Pool({...database,max:1,connectionTimeoutMillis:1000,statement_timeout:650,query_timeout:700});
 alerts?.on('error',()=>console.error('Gateway notice database connection failed'));
 const pool=new Pool({...database,max:4,connectionTimeoutMillis:1000,statement_timeout:650,query_timeout:700});
 pool.on('error',()=>console.error('Guest menu authority database connection failed'));
 const server=createServer({maxHeaderSize:8192,headersTimeout:1000,requestTimeout:1000,connectionsCheckingInterval:100},async(req,res)=>{
  const path=/^\/guest-menu\/([^/]+)(?:\/([^/]+)(?:\/([^/]+)\/([^/]+))?)?$/.exec(req.url??'');
  const id=path?.[1],installationId=path?.[2],cellId=path?.[3],hostname=path?.[4];
  let status=404;
  if(req.method==='POST'&&busy&&alerts&&req.socket.remoteAddress===busy.source){
   const [,kind,venueId,installationId,cell,host,at,limit,extra]=(req.url??'').split('/');
   if(kind==='busy'&&isUuid(venueId)&&isUuid(installationId)&&isUuid(cell)&&isHostname(host)&&at&&extra===undefined
    &&validGatewayLimit(limit)
    &&Number.isFinite(Date.parse(at))&&new Date(at).toISOString()===at){
    try{status=await busy.notify(alerts,{venueId,installationId,cell,host,limit},at);}catch{status=503;}
   }
  }
  if(req.method==='GET'&&isUuid(id)){
   // The dedicated pool bounds the number of queries and the time spent waiting for a connection.
   try{
    if(production===undefined&&installationId===undefined){
     const current=await readGuestMenuRelease(pool,id);
     if(current?.eligible&&current.state!=='blocked'&&!current.waitronBlocked)status=204;
    }else if(isUuid(installationId)&&(cellId===undefined||(isUuid(cellId)&&isHostname(hostname)))){
     if(typeof production==='object'&&isUuid(cellId)&&isHostname(hostname)){
      const environment=cellId===production.production?'production':cellId===production.preparation?'test':undefined;
      if(environment&&await productionMenuAllowed(pool,id,installationId,environment,cellId,hostname,true))status=204;
     }else if(id===production&&(!namedTestBox||(installationId===namedTestBox.installationId&&(!cellId||cellId===namedTestBox.cellId)))){
      if(await productionMenuAllowed(pool,id,installationId,namedTestBox?'test':'production',namedTestBox?.cellId??cellId,hostname,false))status=204;
     }
    }
   }catch{status=503;}
  }
  if(!res.destroyed)res.writeHead(status,{'cache-control':'no-store'}).end();
 });
 try{
  await new Promise<void>((resolve,reject)=>{
   server.once('error',reject);
   server.listen(port,host,()=>{server.removeListener('error',reject);resolve();});
  });
 }catch(error){
  await Promise.all([pool.end(),alerts?.end()]);
  throw error;
 }
 const address=server.address();
 if(!address||typeof address==='string')throw Error('guest_menu_authority_address');
 return {port:address.port,async close(){
  try{
   await new Promise<void>((resolve,reject)=>{
    server.close(error=>error?reject(error):resolve());server.closeAllConnections();
   });
  }finally{await Promise.all([pool.end(),alerts?.end()]);}
 }};
}
