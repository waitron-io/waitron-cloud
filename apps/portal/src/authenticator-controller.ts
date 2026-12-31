import type {SetupPairingLink} from './links.ts';
import {bodyRefusal} from './body-refusal.ts';
import {accountRequest,type ApiResult} from './api.ts';
import type {Copy} from './locale.ts';
import type {EmailChallenge,FactorChallenge,FactorChange,FactorEnrolment,FactorProof,FactorStatus,LoginCompletion,PasswordLogin,RecoveryChallenge} from './authenticator-types.ts';
type Request=<T>(path:string,body?:Record<string,unknown>)=>Promise<ApiResult<T>>;
export const normaliseCode=(code:string)=>code.replace(/\s/g,'');
export const validCode=(code:string,kind:FactorProof['kind'])=>kind==='totp'?/^\d{6}$/.test(code):/^(?:[A-Fa-f0-9]{32}|[A-Fa-f0-9]{8}(?:-[A-Fa-f0-9]{8}){3})$/.test(code);
const stepMs=5*60_000;
export class AuthenticatorController {
  challenge:FactorChallenge|EmailChallenge|RecoveryChallenge|undefined;
  enrolment:FactorEnrolment|undefined;
  status:FactorStatus|undefined;
  password='';proofKind:FactorProof['kind']='totp';proofCode='';confirmation='';
  rememberBrowser=false;
  setupFailed=false;
  readFailed=false;
  pending=false;loaded=false;loadAttempted=false;error:keyof Copy|undefined;
  requiredField:'password'|'proof'|'confirmation'|undefined;
  // Server delays measure elapsed time, including across account and wall-clock changes.
  #retryUntil=0;
  get retryAt(){const remaining=this.#retryUntil-performance.now();return remaining>0?Date.now()+remaining:0;}
  get waiting(){return Math.max(0,Math.ceil((this.#retryUntil-performance.now())/1000));}
  /** By this device's clock, which may differ from Cloud's, so it is never compared with expiresAt. */
  #stepAt=0;
  #account:string|undefined;#generation=0;#reads=0;#lastRefresh=0;#request:Request;#changed:()=>void;
  constructor(changed:()=>void,request:Request=accountRequest){this.#changed=changed;this.#request=request;}
  #clearInput(){this.password='';this.proofCode='';this.confirmation='';}
  fence(){this.readFailed=this.waiting>0;this.rememberBrowser=false;this.#generation++;this.pending=false;this.loaded=false;this.loadAttempted=false;this.error=undefined;this.requiredField=undefined;this.challenge=undefined;this.enrolment=undefined;this.status=undefined;this.#clearInput();}
  account(id:string|undefined,keepSignIn=false){if(id===this.#account)return;this.#account=id;if(!keepSignIn||this.loadAttempted)this.fence();}
  #failure(result:Extract<ApiResult<unknown>,{ok:false}>,change=false,context?:'factor'|'factorSignIn'|'factorVerify'){
    this.#retryUntil=performance.now()+result.retryAfterMs;
    const cause=context&&bodyRefusal(result);
    this.error=result.code==='proof_required'?'actionProofUnavailable':result.code==='pairing_unavailable'?'pairUnavailable':cause?`${context}Request${cause}`:result.status===429?'limited':result.code==='credentials_invalid'?'credentials':result.status===403?'forbidden'
      :change&&(result.status===0||result.status>=500)?'factorChangeUncertain':'factorUnavailable';
  }
  #managementFailure(result:Extract<ApiResult<unknown>,{ok:false}>,change=false){
    this.#failure(result,change,'factor');
    if(result.status===400){
      if(result.code==='invalid_input')this.error='factorCheckSettings';
      if(result.code==='setup_unavailable'){this.error='factorSetupUnavailable';this.enrolment=undefined;}
      if(result.code==='factor_not_active')this.error='factorNotActive';
    }
  }
  #start(){if(this.pending||this.waiting)return undefined;this.pending=true;this.setupFailed=false;this.error=undefined;this.requiredField=undefined;this.#changed();return this.#generation;}
  #required(error:'requiredPassword'|'factorCodeRequired'|'factorCodeInvalid'|'factorConfirmationInvalid'|'connectCodeWrong',field:NonNullable<AuthenticatorController['requiredField']>){if(!this.pending&&!this.waiting){this.error=error;this.requiredField=field;this.#changed();}return false as const;}
  /** Takes up a step that another sign-in call opened. */
  startStep(challenge:FactorChallenge|RecoveryChallenge){this.#stepAt=Date.now();this.proofKind='totp';this.#clearInput();this.challenge=challenge;}
  async startLogin(email:string,password:string,locale?:'en'|'es'):Promise<'authenticated'|'factor'|'reconcile'|false>{
    const generation=this.#start();if(generation===undefined)return false;
    this.challenge=undefined;this.proofKind='totp';this.#clearInput();
    const result=await this.#request<PasswordLogin>('/login',{email,password,...(locale?{locale}:{})});
    if(generation!==this.#generation)return false;this.pending=false;
    if(result.ok){if('challengeToken' in result.value){this.#stepAt=Date.now();this.challenge=result.value;this.#changed();return 'factor';}this.#changed();return 'authenticated';}
    this.#failure(result,false,'factorSignIn');if(this.error==='factorUnavailable')this.error=result.status===400?'invalid':'unavailable';this.#changed();return result.status===0||result.status>=500?'reconcile':false;
  }
  async completeLogin(setupPairing?:SetupPairingLink):Promise<'authenticated'|'tied'|'factor'|'reconcile'|false>{
    const code=normaliseCode(this.proofCode);if(!this.challenge)return false;if(!code)return this.#required('factorCodeRequired','proof');
    const email='emailRequired' in this.challenge;
    const step='recoveryRequired' in this.challenge;
    const recovery=step||'emailRequired' in this.challenge&&!this.challenge.rememberBrowserAllowed&&this.proofKind==='recovery';
    if(!validCode(code,recovery?'recovery':email?'totp':this.proofKind))return this.#required(step||setupPairing||email&&!recovery?'connectCodeWrong':'factorCodeInvalid','proof');
    const generation=this.#start();if(generation===undefined)return false;
    const body={challengeToken:this.challenge.challengeToken,...(email||recovery?{code,...(!recovery&&this.rememberBrowser?{rememberBrowser:true}:{})}:{proof:{kind:this.proofKind,code}}),...(setupPairing ? {setupPairing} : {})};this.#clearInput();
    const result=await this.#request<LoginCompletion>(recovery?'/login/recovery':email?'/login/email':'/login/factor',body);
    if(generation!==this.#generation)return false;this.pending=false;
    if(result.ok){
      const {value}=result;
      this.#stepAt=Date.now();
      this.challenge='recoveryRequired' in value?value:undefined;this.#changed();
      return 'recoveryRequired' in value?'factor':value.setupTied?'tied':'authenticated';
    }
    this.#failure(result,false,'factorVerify');
    const app='factorRequired' in this.challenge,lapsed=Date.now()-this.#stepAt>=stepMs;
    // A recovery code is long and shown once, so a refusal leaves it in the field.
    if(step||setupPairing&&app&&this.proofKind==='recovery')this.proofCode=code;
    if(step){
      if(result.status===401&&!lapsed)this.requiredField='proof';
      this.error=result.status===401?(lapsed?'connectSignInExpired':'connectCodeWrong'):result.status===429?'limited':result.code==='pairing_unavailable'?'connectTaken':'requestFailed';
      this.#changed();return result.status===0||result.status>=500?'reconcile':false;
    }
    if(setupPairing&&app&&(result.status===0||result.status>=500)){this.error='requestFailed';this.#changed();return 'reconcile';}
    // An uncertain completion may have consumed its proof; only a session read can reconcile it.
    if(result.status===0||result.status>=500){this.challenge=undefined;this.error='factorLoginUncertain';this.#changed();return 'reconcile';}
    if(setupPairing&&result.code==='pairing_unavailable')this.error='connectTaken';
    if(setupPairing&&result.status===401){
      if(app&&lapsed)this.error='connectSignInExpired';else{this.error='connectCodeWrong';this.requiredField='proof';}
      this.#changed();return false;
    }
    if(result.status===401&&email){this.error='connectCodeWrong';if(!recovery)this.requiredField='proof';this.#changed();return false;}
    if(result.status===401){this.challenge=undefined;this.#changed();return 'reconcile';}this.#changed();return false;
  }
  async load(){if(!this.#account)return;const generation=this.#start();if(generation===undefined)return;
    this.loadAttempted=true;
    const read=++this.#reads,result=await this.#request<FactorStatus>('/authenticator');if(generation!==this.#generation)return;
    this.pending=false;if(read<this.#lastRefresh){this.#changed();return;}this.readFailed=!result.ok;this.loaded=result.ok;if(result.ok)this.status=result.value;else this.#failure(result);this.#changed();}
  /** Reads the status again without holding up the page. False if that failed, which leaves the page as it was. */
  async reread():Promise<boolean>{
    if(!this.#account||this.waiting)return false;const generation=this.#generation;
    const read=++this.#reads,result=await this.#request<FactorStatus>('/authenticator');if(generation!==this.#generation||read!==this.#reads)return false;
    if(!result.ok)this.#retryUntil=Math.max(this.#retryUntil,performance.now()+result.retryAfterMs);
    else{this.readFailed=false;this.#lastRefresh=read;if(!this.loaded)this.error=undefined;this.status=result.value;this.loaded=true;}
    this.#changed();return result.ok;
  }
  /** Cloud cancels an unfinished set-up when another sign-in method changes. */
  dropEnrolment(){this.enrolment=undefined;this.confirmation='';}
  async refresh(){
    if(!this.#account||this.pending||this.waiting)return;
    this.enrolment=undefined;this.status=undefined;this.loaded=false;this.#clearInput();
    await this.load();
  }
  #authority(setupPairing?:SetupPairingLink){return setupPairing?{setupPairing}:{};}
  async begin(setupPairing?:SetupPairingLink){if(!this.#account||this.loadAttempted&&!this.loaded)return;const body=this.#authority(setupPairing);
    const generation=this.#start();if(generation===undefined)return;
    this.#clearInput();const result=await this.#request<FactorEnrolment>('/authenticator/begin',body);
    if(generation!==this.#generation)return;this.pending=false;this.enrolment=undefined;
    this.setupFailed=!result.ok;
    if(result.ok)this.enrolment=result.value;
    else if(result.status===0||result.status>=500){this.#retryUntil=performance.now()+result.retryAfterMs;this.error='requestFailed';}
    else this.#managementFailure(result);this.#changed();}
  async #change(action:'activate'|'remove'|'regenerate',setupPairing?:SetupPairingLink):Promise<FactorChange|'reconcile'|false>{
    const code=normaliseCode(this.confirmation);
    if(!this.#account||!this.status||this.loadAttempted&&!this.loaded||action==='activate'&&!this.enrolment)return false;
    const authority=this.#authority(setupPairing);
    if(action==='activate'&&!code)return this.#required('factorCodeRequired','confirmation');
    if(action==='activate'&&!validCode(code,'totp'))return this.#required('factorConfirmationInvalid','confirmation');
    const generation=this.#start();if(generation===undefined)return false;
    const active=this.status?.active;
    const body={...authority,...(action==='activate'?{pendingToken:this.enrolment!.pendingToken,code}:{})};this.#clearInput();
    const result=await this.#request<FactorChange>(`/authenticator/${action}`,body);
    if(generation!==this.#generation)return false;this.pending=false;
    if(result.ok){
      if(action==='regenerate'&&active!==undefined&&result.value.active!==active){this.enrolment=undefined;this.challenge=undefined;this.error='factorChangeUncertain';this.#changed();return 'reconcile';}
      this.fence();this.#changed();return result.value;
    }
    this.setupFailed=action==='activate';this.#managementFailure(result,true);
    if(result.status===403&&result.code==='credentials_invalid'){
      this.pending=true;const session=await this.#request<{accountId:string}>('/session');
      if(generation!==this.#generation)return false;this.pending=false;
      // Browsers can repeat a connection-lost POST; its refusal can follow a committed self-revocation.
      if(!session.ok||session.value.accountId!==this.#account){this.enrolment=undefined;this.error='factorChangeUncertain';this.#changed();return 'reconcile';}
    }
    if(result.status===0||result.status>=500){this.challenge=undefined;this.enrolment=undefined;this.loaded=false;this.loadAttempted=true;this.#changed();return 'reconcile';}
    this.#changed();return false;
  }
  activate(setupPairing?:SetupPairingLink){return this.#change('activate',setupPairing);}remove(){return this.#change('remove');}regenerate(){return this.#change('regenerate');}
  async cancel(){if(!this.#account||!this.enrolment)return;const generation=this.#start();if(generation===undefined)return;
    const pendingToken=this.enrolment.pendingToken;this.#clearInput();const result=await this.#request<void>('/authenticator/cancel',{pendingToken});
    if(generation!==this.#generation)return;this.pending=false;this.enrolment=undefined;this.setupFailed=!result.ok;if(!result.ok)this.#managementFailure(result);this.#changed();}
}
