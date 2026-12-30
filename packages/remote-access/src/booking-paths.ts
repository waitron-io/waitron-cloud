import type {OrderPath} from './order-paths.ts';

const address=/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const readable=/^\/(?:[a-z]{2,3}(?:-[a-zA-Z0-9]{2,8})*\/)?(?:book|reservar)(?:\/|\?|$)/;
export const bookingPlace='/_book/api/place/';
export const bookingCreate='/_book/api/bookings';

/** Reserve readable booking paths before the broader menu matcher, even on a bad query. */
export function isBookingPath(target:string){
 return target.startsWith('/_book/')||readable.test(target);
}

function availabilityQuery(query:string|undefined,days:boolean){
 if(!query)return false;
 const required=new Set(days?['party','from','to']:['party','day']);
 const seen=new Set<string>();
 for(const pair of query.split('&')){
  const match=/^(party|zone|from|to|day)=([A-Za-z0-9_-]+)$/.exec(pair);
  if(!match)return false;
  const name=match[1]!;
  if(seen.has(name)||name!=='zone'&&!required.delete(name))return false;
  seen.add(name);
 }
 return required.size===0;
}

export function matchBookingPath(target:string):OrderPath|undefined{
 const path=target.startsWith('/_book/api/')?target:target.split('?',1)[0]!;
 const [page,query,extra]=path.split('?');
 if(extra!==undefined)return;
 const read={path,shareSeconds:0,send:false,sendsPass:false,api:false};
 const availability=/^\/_book\/api\/(days|times)\/([^/]+)$/.exec(page!);
 if(availability&&address.test(availability[2]!)&&availabilityQuery(query,availability[1]==='days'))
  return {...read,api:true};
 if(query!==undefined)return;
 if(readable.test(path)){
  const rest=path.replace(readable,'');
  if(!path.endsWith('/')&&(!rest||address.test(rest)))return read;
  return;
 }
 if(address.test(path.slice('/_book/'.length))||/^\/_book\/b\/[A-Za-z0-9._-]{16,512}$/.test(path))return read;
 if(path.startsWith(bookingPlace)&&address.test(path.slice(bookingPlace.length)))return {...read,api:true};
 if(path===bookingCreate)return {...read,api:true,send:true};
 if(path==='/_book/api/booking')return {...read,api:true,sendsPass:true};
 if(path==='/_book/api/booking/change'||path==='/_book/api/booking/cancel')
  return {...read,api:true,sendsPass:true,send:true};
}
