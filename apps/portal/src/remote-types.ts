import {validEmail} from './email.ts';
import type {RemoteDnsRecord} from '../../../packages/remote-access/src/certificates.ts';
import type {MenuBlockView} from '../../../packages/remote-access/src/menu-block.ts';
export type RemoteKind='staff'|'public';
export type ForwardCause='upstream_non_200'|'upstream_timeout'|'upstream_response_limit'|'upstream_transport'|'forward_internal';
export interface PublicForwardView {category:ForwardCause|null;observedAt:string;expiresAt:string}
export interface GuestMenuView {version:1;venueId:string;live:true;revision:number;state:'off'|'blocked';waitronBlock?:MenuBlockView;}
interface RemoteName {assigned:string;current:string;recordMoved?:boolean;}
export interface VenueDnsAlias {type:'CNAME';name:string;value:string;status?:'verified'|'unverified'|'unknown'}
export interface VenueEmailSettings {
 replyTo:string|null;domain?:{address:string|null;records:VenueDnsAlias[]};
 sender?:{address:string;signing:'not_started'|'waiting'|'failed'|'verified'|null};
}
export interface RemoteView {openedAddresses?:string[];venueName?:{eligible:boolean;hostname?:string;state?:"setting-up"|"open"|"blocked";reason?:string;contactEmail?:string;disabledAt?:string};venueEmail?:VenueEmailSettings;guestMenu?:GuestMenuView;publicForward?:PublicForwardView|null;connectedRequired?:true;/** Absent when the owner may change both. */changeable?:readonly RemoteKind[];installationId:string;revision:number;revoked:boolean;names:Record<RemoteKind,RemoteName>|null;service:{state:'unconfigured'|'provisioning'|'ready'|'failed';health:'unknown'|'healthy'|'degraded'|'failed';observedAt:string|null;validUntil:string|null};}
export interface RemoteDns {installationId:string;kind:RemoteKind;hostname:string;records:[RemoteDnsRecord];}
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const id=(v:unknown)=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v);
export const remoteHostname=(v:unknown):v is string=>typeof v==='string'&&v.length<=237&&v.includes('.')&&v.split('.').every(s=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s))&&!/^\d+(\.\d+){3}$/.test(v);
const iso=(v:unknown):v is string=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
function validMenuBlock(v:unknown):v is MenuBlockView{
 const text=(value:unknown,limit:number)=>typeof value==='string'&&!!value.trim()&&[...value].length<=limit;
 const day=(value:unknown)=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&iso(value+'T00:00:00.000Z');
 return object(v)&&(v.ground==='law'||v.ground==='terms'||v.ground==='order')&&text(v.explanation,4000)
  &&(v.ground==='order'?v.rule===null&&v.facts===null&&text(v.authority,500)&&text(v.orderReference,200)&&day(v.orderDate)&&(v.scope===null||text(v.scope,500))&&text(v.challenge,1000)
   :text(v.rule,1000)&&text(v.facts,4000)&&['authority','orderReference','orderDate','scope','challenge'].every(key=>v[key]===null))
  &&typeof v.reportLed==='boolean'&&typeof v.ownerBlocked==='boolean'&&iso(v.since)
  &&(v.contactEmail===undefined||typeof v.contactEmail==='string'&&validEmail(v.contactEmail));
}
export function validGuestMenuView(v:unknown):v is GuestMenuView{
 return object(v)&&v.version===1&&id(v.venueId)&&v.live===true&&Number.isSafeInteger(v.revision)&&Number(v.revision)>=0&&(v.state==='off'||v.state==='blocked')
  &&(v.waitronBlock===undefined||v.state==='blocked'&&validMenuBlock(v.waitronBlock));
}
function validForward(v:unknown):boolean{
 if(v===null||v===undefined)return true;
 return object(v)&&Object.keys(v).sort().join(',')==='category,expiresAt,observedAt'
  &&(v.category===null||(typeof v.category==='string'&&['upstream_non_200','upstream_timeout','upstream_response_limit','upstream_transport','forward_internal'].includes(v.category)))
  &&iso(v.observedAt)&&iso(v.expiresAt)&&Date.parse(v.expiresAt)>Date.parse(v.observedAt)&&Date.parse(v.expiresAt)<=Date.parse(v.observedAt)+300000;
}
function validRemoteName(v:unknown):v is RemoteName{
 return object(v)&&remoteHostname(v.assigned)&&remoteHostname(v.current)
  &&(v.recordMoved===undefined||typeof v.recordMoved==='boolean')
  &&(v.recordMoved!==true||v.current!==v.assigned);
}
export function sameVenueDnsRecords(expected:VenueDnsAlias[],current?:VenueDnsAlias[]):boolean{
 return current?.length===expected.length&&expected.every((record,index)=>
  record.name===current[index]!.name&&record.value===current[index]!.value);
}
export function validVenueEmail(v:unknown):v is VenueEmailSettings{
 if(!object(v)||!(v.replyTo===null||typeof v.replyTo==='string'&&validEmail(v.replyTo)))return false;
 const {domain,sender}=v;
 if(sender!==undefined&&(!object(sender)||typeof sender.address!=='string'||!validEmail(sender.address)
  ||!(sender.signing===null||sender.signing==='not_started'||sender.signing==='waiting'||sender.signing==='failed'||sender.signing==='verified')))return false;
 const dnsName=(value:unknown)=>typeof value==='string'&&value.length<=253&&value.includes('.')
  &&value.split('.').every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
 return domain===undefined||object(domain)&&(domain.address===null||typeof domain.address==='string'&&validEmail(domain.address))
  &&Array.isArray(domain.records)&&domain.records.length<=3&&domain.records.every(record=>object(record)&&record.type==='CNAME'
   &&typeof record.name==='string'&&record.name.length<=253&&dnsName(record.name.replace('._domainkey.','.'))&&dnsName(record.value)
   &&(record.status===undefined||record.status==='verified'||record.status==='unverified'||record.status==='unknown'));
}
export function validRemoteView(v:unknown):v is RemoteView{
 if(!object(v)||(v.venueEmail!==undefined&&!validVenueEmail(v.venueEmail))||(v.guestMenu!==undefined&&!validGuestMenuView(v.guestMenu))||!validForward(v.publicForward)||(v.publicForward!=null&&(v.revoked===true||v.names===null))||!id(v.installationId)||!Number.isSafeInteger(v.revision)||(v.revision as number)<0||typeof v.revoked!=='boolean'||!object(v.service))return false;
 if(v.openedAddresses!==undefined&&(!Array.isArray(v.openedAddresses)||!v.openedAddresses.every(remoteHostname)))return false;
 const choice=v.venueName;
 if(choice!==undefined){
  if(!object(choice)||typeof choice.eligible!=='boolean')return false;
  if(choice.hostname!==undefined&&(!remoteHostname(choice.hostname)||!['setting-up','open','blocked'].includes(String(choice.state))))return false;
  if(choice.state==='blocked'&&(typeof choice.disabledAt!=='string'||!Number.isFinite(Date.parse(choice.disabledAt))||
   typeof choice.reason!=='string'||(choice.contactEmail!==undefined&&(typeof choice.contactEmail!=='string'||!validEmail(choice.contactEmail)))))return false;
 }
 const names=v.names;
 return (v.connectedRequired===undefined||v.connectedRequired===true)&&(v.changeable===undefined||Array.isArray(v.changeable)&&v.changeable.length>0&&v.changeable.every(k=>k==='staff'||k==='public'))&&(names===null||(object(names)&&['staff','public'].every(k=>validRemoteName(names[k]))))&&['unconfigured','provisioning','ready','failed'].includes(String(v.service.state))&&['unknown','healthy','degraded','failed'].includes(String(v.service.health))&&(v.service.validUntil===null||(typeof v.service.validUntil==='string'&&Number.isFinite(Date.parse(v.service.validUntil))))&&(v.service.observedAt===null||(typeof v.service.observedAt==='string'&&Number.isFinite(Date.parse(v.service.observedAt))));
}
export function validRemoteDns(v:unknown):v is RemoteDns{
 if(!object(v)||!id(v.installationId)||!['staff','public'].includes(String(v.kind))||!remoteHostname(v.hostname)||!Array.isArray(v.records)||v.records.length!==1)return false;
 const [record]=v.records;return object(record)&&record.type==='CNAME'&&record.name===v.hostname&&remoteHostname(record.value);
}

export function remoteReady(v:RemoteView|undefined,now=Date.now()):boolean {return !!v&&!v.revoked&&v.service.state==='ready'&&v.service.health==='healthy'&&!!v.service.validUntil&&Date.parse(v.service.validUntil)>now;}
