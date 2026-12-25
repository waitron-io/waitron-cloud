export type FactorProof={kind:'totp'|'recovery';code:string};
export type FactorChallenge={factorRequired:true;challengeToken:string;expiresAt:string};
export type EmailChallenge={emailRequired:true;challengeToken:string;expiresAt:string;rememberBrowserAllowed?:true};
/** The emailed code was right, and connecting the box takes one of the account's recovery codes too. */
export type RecoveryChallenge={recoveryRequired:true;challengeToken:string;expiresAt:string};
export type LoginCompletion={accountId:string;setupTied?:boolean}|RecoveryChallenge;
export type PasswordLogin={accountId:string}|FactorChallenge|EmailChallenge;
export type FactorStatus={active:boolean;version:number;recoveryCodesRemaining:number;available:boolean};
export type FactorEnrolment={pendingToken:string;secret:string;uri:string;expiresAt:string};
export type FactorChange={status:'changed';active:boolean;recoveryCodes?:string[]};
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const exact=(value:Record<string,unknown>,keys:string[])=>Object.keys(value).sort().join(',')===keys.sort().join(',');
const token=(value:unknown)=>typeof value==='string'&&/^[A-Za-z0-9_-]{43}$/.test(value);
const date=(value:unknown)=>typeof value==='string'&&Number.isFinite(Date.parse(value));
export function validPasswordLogin(value:unknown,status:number):value is PasswordLogin {
  if(!object(value))return false;
  if(status===200)return exact(value,['accountId'])&&typeof value.accountId==='string'&&value.accountId.length>0;
  return status===202&&token(value.challengeToken)&&date(value.expiresAt)&&
    (exact(value,['factorRequired','challengeToken','expiresAt'])&&value.factorRequired===true||(exact(value,['emailRequired','challengeToken','expiresAt'])||exact(value,['emailRequired','challengeToken','expiresAt','rememberBrowserAllowed'])&&value.rememberBrowserAllowed===true)&&value.emailRequired===true);
}
/** A sign-in that names a box's request is told whether it was tied to it. */
export function validLoginCompletion(value:unknown,status:number,path:string,forSetup:boolean):value is LoginCompletion {
  if(!object(value))return false;
  if(status===202)return forSetup&&path==='/login/email'&&exact(value,['recoveryRequired','challengeToken','expiresAt'])&&value.recoveryRequired===true&&token(value.challengeToken)&&date(value.expiresAt);
  return status===200&&exact(value,forSetup?['accountId','setupTied']:['accountId'])&&typeof value.accountId==='string'&&value.accountId.length>0&&(!forSetup||typeof value.setupTied==='boolean');
}
export type CodeSignIn={accountId:string;setupTied:boolean}|FactorChallenge|RecoveryChallenge;
/** The password after an emailed code. A new account is never tied, because it has no method yet. */
export function validCodeSignIn(value:unknown,status:number):value is CodeSignIn {
  return status===201?validLoginCompletion(value,200,'',true)&&'setupTied' in value&&!value.setupTied
    :status===202&&object(value)&&'factorRequired' in value?validPasswordLogin(value,status):validLoginCompletion(value,status,'/login/email',true);
}
export function validFactorStatus(value:unknown):value is FactorStatus {
  return object(value)&&exact(value,['active','version','recoveryCodesRemaining','available'])&&typeof value.active==='boolean'&&typeof value.available==='boolean'
    &&Number.isSafeInteger(value.version)&&(value.version as number)>=0&&(!value.active||(value.version as number)>0)
    &&Number.isInteger(value.recoveryCodesRemaining)&&(value.recoveryCodesRemaining as number)>=0&&(value.recoveryCodesRemaining as number)<=10;
}
export function validFactorEnrolment(value:unknown):value is FactorEnrolment {
  if(!object(value)||!exact(value,['pendingToken','secret','uri','expiresAt'])||!token(value.pendingToken)||!date(value.expiresAt)
    ||typeof value.secret!=='string'||!/^[A-Z2-7]{16,128}$/.test(value.secret)||typeof value.uri!=='string'||value.uri.length>2048)return false;
  try{const uri=new URL(value.uri);return uri.protocol==='otpauth:'&&uri.hostname==='totp'&&!uri.username&&!uri.password&&!uri.hash&&uri.searchParams.get('secret')===value.secret;}catch{return false;}
}
export function validFactorChange(value:unknown,action:'activate'|'regenerate'|'remove'):value is FactorChange {
  if(!object(value)||value.status!=='changed'||typeof value.active!=='boolean')return false;
  if(action==='activate'&&!value.active||action==='remove'&&value.active)return false;
  if(exact(value,['status','active']))return action!=='regenerate';
  if(action==='remove')return false;
  return exact(value,['status','active','recoveryCodes'])&&Array.isArray(value.recoveryCodes)&&value.recoveryCodes.length===10
    &&value.recoveryCodes.every(code=>typeof code==='string'&&/^[A-F0-9]{32}$/.test(code))&&new Set(value.recoveryCodes).size===10;
}
