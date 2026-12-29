export interface ReplacementView {
 recentContact?:boolean;hasReplacementChart?:boolean;
 requestId:string;pointId:string|null;source:RecoverySource;venueId:string;oldInstallationId:string;nodeId:string;
 environment:'test'|'production';publicKey:string;peerPublicKey:string;state:'awaiting_owner'|'complete';expiresAt:string;
 organisationName:string;legalBusinessName:string;
 registration:null|{venueId:string;installationId:string;organisationId:string;legalBusinessId:string};
}
export type RecoverySource={kind:'snapshot';pointId:string}|{kind:'continuous';recoverableAt:string;sourceNodeId:string};
type RecoveryOperationSource=RecoverySource|{kind:'snapshot';pointId:null};
export interface SnapshotCheck {liveUnavailable?:true;venueId:string;status:'live'|'months'|'checked'|'none'|'unavailable'}
export interface RecoveryView {
 requestId:string;state:'awaiting_owner'|'approved';expiresAt:string;operationId:string|null;
 operation:null|{liveUnavailable?:true;liveApproved?:true;id:string;venueId:string;pointId:string|null;source:RecoveryOperationSource;mode:'failure';status:'pending'|'restored'|'closed';expiresAt:string};
 replacement?:ReplacementView|null;
 acceptedSource?:RecoverySource['kind'];
 snapshotCheck?:SnapshotCheck;
}
const uuid=(v:unknown)=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v);
export const validRecoveryDate=(v:unknown):v is string=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
const keys=['requestId','pointId','source','venueId','oldInstallationId','nodeId','environment','publicKey','peerPublicKey','state','expiresAt','organisationName','legalBusinessName','registration'];
const exact=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).length===keys.length&&keys.every(k=>k in v);
function validSource(value:unknown):value is RecoverySource{
 if(!value||typeof value!=='object'||Array.isArray(value))return false;const v=value as Record<string,unknown>;
 return v.kind==='snapshot'?exact(v,['kind','pointId'])&&uuid(v.pointId)
  :v.kind==='continuous'&&exact(v,['kind','recoverableAt','sourceNodeId'])&&validRecoveryDate(v.recoverableAt)&&uuid(v.sourceNodeId);
}
function sameSource(a:RecoverySource,b:RecoveryOperationSource){return a.kind===b.kind&&(a.kind==='snapshot'&&b.kind==='snapshot'?a.pointId===b.pointId:a.kind==='continuous'&&b.kind==='continuous'&&a.recoverableAt===b.recoverableAt&&a.sourceNodeId===b.sourceNodeId);}
const canonicalBase64=(v:unknown,length:number,url:boolean)=>{
 if(typeof v!=='string'||!(url?/^[A-Za-z0-9_-]+$/:/^[A-Za-z0-9+/]+={0,2}$/).test(v))return false;
 try{const bytes=Uint8Array.from(atob(url?v.replace(/-/g,'+').replace(/_/g,'/'):v),c=>c.charCodeAt(0));
  if(bytes.length!==length)return false;
  const encoded=btoa(String.fromCharCode(...bytes));return (url?encoded.replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,''):encoded)===v;
 }catch{return false;}
};
function validReplacement(value:unknown,requestId:string,op:NonNullable<RecoveryView['operation']>):value is ReplacementView{
 if(!value||typeof value!=='object')return false;
 const v=value as Record<string,unknown>;
 if(!exact(v,keys)&&!(v.environment==='production'&&v.state==='awaiting_owner'&&
  exact(v,[...keys,'recentContact','hasReplacementChart'])&&typeof v.recentContact==='boolean'&&typeof v.hasReplacementChart==='boolean'))return false;
 if(v.environment!=='test'&&!(v.environment==='production'&&(op.source.kind==='snapshot'||op.liveApproved===true)))return false;
 if(v.requestId!==requestId||v.pointId!==op.pointId||!validSource(v.source)||!sameSource(v.source,op.source)||v.venueId!==op.venueId||!uuid(v.oldInstallationId)||!uuid(v.nodeId)||!validRecoveryDate(v.expiresAt)||typeof v.organisationName!=='string'||!v.organisationName.trim()||typeof v.legalBusinessName!=='string'||!v.legalBusinessName.trim())return false;
 if(!canonicalBase64(v.publicKey,44,true)||!canonicalBase64(v.peerPublicKey,32,false))return false;
 const der=atob((v.publicKey as string).replace(/-/g,'+').replace(/_/g,'/'));
 if(der.slice(0,12)!=='0*\x30\x05\x06\x03+ep\x03!\x00')return false;
 if(v.state==='awaiting_owner')return op.status==='restored'&&v.registration===null;
 if(v.state!=='complete'||!v.registration||typeof v.registration!=='object')return false;
 const reg=v.registration as Record<string,unknown>;
 return Object.keys(reg).length===4&&reg.venueId===v.venueId&&uuid(reg.installationId)&&uuid(reg.organisationId)&&uuid(reg.legalBusinessId);
}
export function validRecoveryView(value:unknown):value is RecoveryView {
 if(!value||typeof value!=='object'||Array.isArray(value))return false;const v=value as Record<string,unknown>;
 const optional=['replacement','acceptedSource','snapshotCheck'].filter(key=>Object.hasOwn(v,key));
 if(!exact(v,['requestId','state','expiresAt','operationId','operation',...optional]))return false;
 if(v.acceptedSource!==undefined&&(v.state!=='awaiting_owner'||(v.acceptedSource!=='snapshot'&&v.acceptedSource!=='continuous')))return false;
 if(v.snapshotCheck!==undefined){
  if(v.acceptedSource!=='snapshot'||!v.snapshotCheck||typeof v.snapshotCheck!=='object')return false;
  const check=v.snapshotCheck as Record<string,unknown>;
  if(!exact(check,['venueId','status',...(check.liveUnavailable===true&&(check.status==='checked'||check.status==='months')?['liveUnavailable']:[])])||!uuid(check.venueId)||(check.status!=='live'&&check.status!=='months'&&check.status!=='checked'&&check.status!=='none'&&check.status!=='unavailable'))return false;
 }
 if(!uuid(v.requestId)||!validRecoveryDate(v.expiresAt))return false;
 if(v.state==='awaiting_owner')return v.operationId===null&&v.operation===null&&(v.replacement===undefined||v.replacement===null);
 if(v.state!=='approved'||v.operationId!==v.requestId||!v.operation||typeof v.operation!=='object')return false;
 const op=v.operation as Record<string,unknown>;
 const source=op.source as Record<string,unknown>|null|undefined;
 const awaitingCopy=source?.kind==='snapshot'&&exact(source,['kind','pointId'])&&source.pointId===null&&op.status!=='restored';
 if(!exact(op,[...(op.liveUnavailable===true&&awaitingCopy&&!op.liveApproved?['liveUnavailable']:[]),...(op.liveApproved===true?['liveApproved']:[]),'id','venueId','pointId','source','mode','status','expiresAt'])||op.id!==v.requestId||!uuid(op.venueId)||(!validSource(source)&&!awaitingCopy)||op.pointId!==(source?.kind==='snapshot'?source.pointId:null)||op.mode!=='failure'||!['pending','restored','closed'].includes(String(op.status))||!validRecoveryDate(op.expiresAt))return false;
 return v.replacement===undefined||v.replacement===null||validReplacement(v.replacement,v.requestId as string,op as NonNullable<RecoveryView['operation']>);
}
