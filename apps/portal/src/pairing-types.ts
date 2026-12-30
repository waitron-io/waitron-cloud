export interface PairingBusiness {organisationId:string;legalBusinessId:string;organisationName:string;legalBusinessName:string;countryCode:string;}
export interface PairingView {requestId:string;venueId:string;environment:'test'|'production';expiresAt:string;
  state:'awaiting_cloud'|'awaiting_local'|'complete';venueName?:string;organisationId?:string;legalBusinessId?:string;organisationName?:string;legalBusinessName?:string;
  replacing?:{installationId:string;address:string|null;lastContactAt:string|null;recentContact:boolean};keptAddress?:string;preparation?:true;}
const uuid=(v:unknown)=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const name=(v:unknown)=>typeof v==='string'&&v.trim().length>0&&v.length<=200;
function binding(data:Record<string,unknown>){return uuid(data.organisationId)&&uuid(data.legalBusinessId)&&name(data.organisationName)&&name(data.legalBusinessName);}
export function validBusinesses(value:unknown):boolean {
  return Array.isArray(value)&&value.every(v=>v&&typeof v==='object'&&binding(v)&&typeof v.countryCode==='string'&&/^[A-Z]{2}$/.test(v.countryCode));
}
const hostName=(v:unknown)=>typeof v==='string'&&v.trim().length>0&&v.length<=253;
function validReplacing(value:unknown):boolean {
  if(!value||typeof value!=='object')return false;
  const {installationId,address,lastContactAt,recentContact}=value as Record<string,unknown>;
  return uuid(installationId)&&typeof recentContact==='boolean'&&(address===null||hostName(address))
    &&(lastContactAt===null||(typeof lastContactAt==='string'&&Number.isFinite(Date.parse(lastContactAt))));
}
export function validPairingView(data:Record<string,unknown>):boolean {
  const {venueName}=data;
  return uuid(data.requestId)&&(data.venueId===''||uuid(data.venueId))&&['test','production'].includes(String(data.environment))
    &&(venueName===undefined||(typeof venueName==='string'&&venueName.trim().length>0&&[...venueName].length<=120))
    &&(data.keptAddress===undefined||hostName(data.keptAddress))
    &&(data.preparation===undefined||data.preparation===true)
    &&(data.replacing===undefined||validReplacing(data.replacing))
    &&typeof data.expiresAt==='string'&&Number.isFinite(Date.parse(data.expiresAt))
    &&(data.state==='awaiting_cloud'||(['awaiting_local','complete'].includes(String(data.state))&&binding(data)));
}
