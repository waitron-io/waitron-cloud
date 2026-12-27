// Imitation Amazon: storage, the storage key as storage uses it, and the service that gives short-lived keys.
// It applies the rights as Amazon's pages describe them. Agreeing with it proves nothing about Amazon itself.
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {createServer} from 'node:https';
import type {AddressInfo} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import tls from 'node:tls';
export type Right={Sid?:string;Effect:string;Action:string|string[];Resource:string|string[];Condition?:Record<string,Record<string,string|string[]>>};
type Trust={principal:string}|{subject:string};
export const account='333333333333',region='eu-south-2',arn=(role:string)=>`arn:aws:iam::${account}:role/${role}`;
export const storageKey=`arn:aws:kms:${region}:${account}:key/44444444-4444-4444-4444-444444444444`;
const list=(value:string|string[])=>[value].flat();
const like=(pattern:string,value:string)=>new RegExp('^'+pattern.split('*').map(part=>part.replace(/[.+?^${}()|[\]\\]/g,'\\$&')).join('.*')+'$').test(value);
function holds(right:Right,facts:Record<string,string>){
 return Object.entries(right.Condition??{}).every(([operator,wanted])=>Object.entries(wanted).every(([name,values])=>{
  const fact=facts[name];
  if(operator==='Null')return (fact===undefined)===(values==='true');
  if(operator!=='StringEquals'&&operator!=='StringLike')throw Error('not imitated: '+operator);
  return fact!==undefined&&list(values).some(value=>operator==='StringLike'?like(value,fact):value===fact);
 }));
}
const allowed=(rights:Right[],action:string,resource:string,facts:Record<string,string>)=>rights.some(right=>right.Effect==='Allow'&&list(right.Action).includes(action)&&list(right.Resource).some(pattern=>like(pattern,resource))&&holds(right,facts));
export async function amazon(){
 const dir=mkdtempSync(join(tmpdir(),'cloud-amazon-'));
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','2','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost','-keyout',join(dir,'key.pem'),'-out',join(dir,'cert.pem')],{stdio:'ignore'});
 const ca=readFileSync(join(dir,'cert.pem'),'utf8');
 // The library signs in as its own role through a connection that takes no certificate from us.
 tls.setDefaultCACertificates([...tls.getCACertificates('default'),ca]);
 const state={ca,dir,endpoint:'',
  files:new Map<string,Buffer>(),roles:new Map<string,{trust:Trust;rights:Right[]}>(),
  keys:new Map<string,{role:string;ends:number;narrowed?:Right[]}>(),
  asked:[] as {action:string;role:string;seconds:number;policy:string|null}[],calls:[] as string[],
  /** Seconds that the program's own key lasts, and how far Amazon's clock runs ahead of ours. */
  life:3600,ahead:0,
  async close(){server.closeAllConnections();server.close();await once(server,'close');rmSync(dir,{recursive:true,force:true});}};
 const server=createServer({key:readFileSync(join(dir,'key.pem')),cert:ca},async(request,response)=>{
  const chunks:Buffer[]=[];for await(const chunk of request)chunks.push(chunk as Buffer);let body=Buffer.concat(chunks);
  const url=new URL(request.url!,'https://localhost'),query=url.searchParams;
  const signed=/Credential=([^/]+)\//.exec(request.headers.authorization??'')?.[1]??query.get('X-Amz-Credential')?.split('/')[0]??'';
  const key=state.keys.get(signed),reply=(status:number,text='')=>{response.writeHead(status,{'content-type':'application/xml'}).end(request.method==='HEAD'?undefined:text);};
  const refuse=(status:number,code:string,message=code)=>reply(status,`<Error><Code>${code}</Code><Message>${message}</Message></Error>`);
  if(url.pathname==='/'&&request.method==='POST'){
   const form=new URLSearchParams(body.toString()),action=form.get('Action')!,role=form.get('RoleArn')!.split('/').pop()!,policy=form.get('Policy'),trust=state.roles.get(role)?.trust;
   const no=(why:string)=>reply(403,`<ErrorResponse><Error><Type>Sender</Type><Code>AccessDenied</Code><Message>${why}</Message></Error></ErrorResponse>`);
   state.asked.push({action,role,seconds:Number(form.get('DurationSeconds')??3600),policy});
   const trusted=action==='AssumeRole'?trust&&'principal' in trust&&key&&trust.principal===arn(key.role)
    :trust&&'subject' in trust&&JSON.parse(Buffer.from(form.get('WebIdentityToken')!.split('.')[1]!,'base64url').toString()).sub===trust.subject;
   if(!trusted)return no('not trusted');
   if((policy??'').length>2048)return no('policy too long');
   const id='ASIA'+randomUUID().replaceAll('-','').slice(0,16).toUpperCase(),ends=Date.now()+state.ahead+(action==='AssumeRole'?Number(form.get('DurationSeconds')??3600):state.life)*1000;
   state.keys.set(id,{role,ends,...(policy?{narrowed:JSON.parse(policy).Statement}:{})});
   return reply(200,`<${action}Response xmlns="https://sts.amazonaws.com/doc/2011-06-15/"><${action}Result><Credentials><AccessKeyId>${id}</AccessKeyId><SecretAccessKey>s</SecretAccessKey><SessionToken>t</SessionToken><Expiration>${new Date(ends).toISOString()}</Expiration></Credentials></${action}Result></${action}Response>`);
  }
  if(!key)return refuse(403,'InvalidAccessKeyId');
  if(key.ends<=Date.now())return refuse(400,'ExpiredToken');
  const path=decodeURIComponent(url.pathname).slice(1),object='arn:aws:s3:::'+path,version=query.has('versionId')?'Version':'',method=request.method!;
  const facts:Record<string,string>={'kms:ViaService':`s3.${region}.amazonaws.com`,'kms:EncryptionContext:aws:s3:arn':object};
  if(request.headers['if-none-match'])facts['s3:if-none-match']=String(request.headers['if-none-match']);
  const needs=!path.includes('/')||path.endsWith('/')?['s3:ListBucket']:({GET:['s3:GetObject'+version,'kms:Decrypt'],PUT:['s3:PutObject','kms:GenerateDataKey'],DELETE:['s3:DeleteObject'+version]} as Record<string,string[]>)[method];
  if(!needs)throw Error('not imitated: '+method);
  const missing=needs.filter(action=>[state.roles.get(key.role)!.rights,key.narrowed].some(rights=>rights&&!allowed(rights,action,action.startsWith('kms:')?storageKey:object,facts)));
  state.calls.push(`${key.role} ${method} ${path} ${missing.length?'refused':'allowed'}`);
  if(missing.length)return refuse(403,'AccessDenied','not authorized to perform '+missing);
  const file=state.files.get(path);
  if(method==='PUT'){
   if(request.headers['if-none-match']==='*'&&file)return refuse(412,'PreconditionFailed');
   if(request.headers['content-encoding']==='aws-chunked')body=unchunk(body);
   state.files.set(path,body);response.setHeader('etag',`"${createHash('md5').update(body).digest('hex')}"`);return reply(200);
  }
  if(method==='DELETE'){state.files.delete(path);return reply(204);}
  if(!file)return refuse(404,'NoSuchKey');
  response.writeHead(200,{'content-length':file.length}).end(file);
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');state.endpoint='https://localhost:'+(server.address() as AddressInfo).port;
 return state;
}
function unchunk(body:Buffer){
 const parts:Buffer[]=[];let at=0;
 for(;;){const end=body.indexOf('\r\n',at),size=parseInt(body.subarray(at,end).toString(),16);if(!size)return Buffer.concat(parts);parts.push(body.subarray(end+2,end+2+size));at=end+size+4;}
}
/** Runs with only these AWS settings, so nothing on the developer's own machine can sign anything. */
export async function withAwsSettings<T>(settings:Record<string,string>,run:()=>Promise<T>|T):Promise<T>{
 const saved=Object.fromEntries(Object.entries(process.env).filter(([name])=>name.startsWith('AWS_')));
 const clear=()=>{for(const name of Object.keys(process.env))if(name.startsWith('AWS_'))delete process.env[name];};
 clear();Object.assign(process.env,{AWS_EC2_METADATA_DISABLED:'true',AWS_CONFIG_FILE:'/dev/null',AWS_SHARED_CREDENTIALS_FILE:'/dev/null'},settings);
 try{return await run();}finally{clear();Object.assign(process.env,saved);}
}
