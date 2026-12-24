import {uuidPattern} from './manifest.ts';

/** One of the ordering addresses, without the query it came with. A guest's `POST` goes to those with `send`, a read to the rest. */
export interface OrderPath {path:string;send:boolean;api:boolean;shareSeconds:number;sendsPass:boolean}

export const orderCollectionPath='/_order/collect';
export const orderLivePath='/_order/api/live/';
const id=uuidPattern;
const orderPaths=([
 ['collect',60,false],
 ['t/[A-Za-z0-9_-]{22,43}',0,false],
 ['o/[A-Za-z0-9._-]{16,512}',0,false],
 [`back/${id}`,0,false],
 [`api/live/(?:collect|${id})`,5,false],
 [`api/menu/${id}/[A-Za-z0-9-]{2,35}`,60,false],
 ['api/order',0,true],
 [`api/table(?:/${id})?`,0,true],
 [`api/orders/${id}`,0,true],
 [`api/payments/${id}`,0,false],
] as const).map(([pattern,shareSeconds,sendsPass])=>({pattern:new RegExp(`^/_order/${pattern}$`),shareSeconds,sendsPass,api:pattern.startsWith('api/')}));
const sendPath=new RegExp(`^/_order/api/(?:visits|check|orders(?:/${id}/withdraw)?|dishes/${id}|call|cancel|split|payments(?:/${id}/stop)?)$`);

export function matchOrderPath(target:string):OrderPath|undefined{
 const path=target.split('?',1)[0]!;
 if(sendPath.test(path))return {path,send:true,api:true,shareSeconds:0,sendsPass:true};
 const match=orderPaths.find(({pattern})=>pattern.test(path));
 return match&&{path,send:false,api:match.api,shareSeconds:match.shareSeconds,sendsPass:match.sendsPass};
}

export const orderPagePolicy="default-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
export const orderRefusals:Record<number,string>={
 400:'request.invalid',403:'request.foreign',404:'ordering.not_offered',405:'request.method',413:'request.too_large',429:'limit.reached',503:'venue.unavailable',
};
export const orderBodyBytes=65_536;
export const jsonType=/^application\/json(?:\s*;|$)/i;
