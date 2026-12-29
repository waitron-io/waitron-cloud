// Imitation Amazon: storage, the storage key as storage uses it, and the service that gives short-lived keys.
// It applies the rights as Amazon's pages describe them. Agreeing with it proves nothing about Amazon itself.
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {rmSync,writeFileSync} from 'node:fs';
import {Agent,createServer,request as httpsRequest} from 'node:https';
import type {AddressInfo} from 'node:net';
import {join} from 'node:path';
import tls from 'node:tls';
import {S3Client,DeleteObjectCommand,GetObjectCommand,ListObjectsV2Command,PutObjectCommand} from '@aws-sdk/client-s3';
import type {StorageCredentials} from '../../src/storage.ts';
import {localhostCertificate} from './localhost-certificate.ts';
export type Right={Sid?:string;Effect:string;Action:string|string[];Resource:string|string[];Condition?:Record<string,Record<string,string|string[]>>};
type Trust={principal:string}|{subject:string};
export const account='333333333333',region='eu-south-2',arn=(role:string)=>`arn:aws:iam::${account}:role/${role}`;
export const storageKey=`arn:aws:kms:${region}:${account}:key/44444444-4444-4444-4444-444444444444`;
const list=(value:string|string[])=>[value].flat();
const like=(pattern:string,value:string)=>new RegExp('^'+pattern.split('*').map(part=>part.replace(/[.+?^${}()|[\]\\]/g,'\\$&')).join('.*')+'$').test(value);
function holds(right:Right,facts:Record<string,string>){
 return Object.entries(right.Condition??{}).every(([operator,wanted])=>Object.entries(wanted).every(([name,values])=>{
  const fact=facts[name];
  if(operator==='ForAllValues:StringEquals')return fact!==undefined&&fact.split(',').every(tag=>list(values).includes(tag));
  if(operator==='Null')return (fact===undefined)===(values==='true');
  if(operator!=='StringEquals'&&operator!=='StringLike')throw Error('not imitated: '+operator);
  return fact!==undefined&&list(values).some(value=>operator==='StringLike'?like(value,fact):value===fact);
 }));
}
export const allowed=(rights:Right[],action:string,resource:string,facts:Record<string,string>)=>rights.some(right=>right.Effect==='Allow'&&list(right.Action).includes(action)&&list(right.Resource).some(pattern=>like(pattern,resource))&&holds(right,facts));
export async function amazon(){
 const {directory,caFile,ca,key:serverKey}=localhostCertificate();
 // The library signs in as its own role through a connection that takes no certificate from us.
 // Of two trusted certificates with one name only the first is tried, so close() takes this one away again.
 const trusted=tls.getCACertificates('default');tls.setDefaultCACertificates([...trusted,ca]);
 const state={ca,caFile,endpoint:'',
  files:new Map<string,Buffer>(),roles:new Map<string,{trust:Trust;rights:Right[]}>(),
  keys:new Map<string,{role:string;ends:number;narrowed?:Right[]}>(),
  asked:[] as {action:string;role:string;seconds:number;policy:string|null}[],calls:[] as string[],answers:[] as string[],
  /** Seconds that the program's own key lasts, and how far Amazon's clock runs ahead of ours. */
  life:3600,ahead:0,
  /** While true, the service that gives keys takes every request and never answers. */
  silent:false,
  /** Runs once a request has arrived and before its body is read. */
  onArrival:undefined as (()=>void)|undefined,
  /** The settings under which a program signs in as this role, as the cluster gives them. */
  signInAs(role:string,subject:string){
   const token=join(directory,'token');writeFileSync(token,`h.${Buffer.from(JSON.stringify({sub:subject})).toString('base64url')}.s`);
   return {AWS_ROLE_ARN:arn(role),AWS_WEB_IDENTITY_TOKEN_FILE:token,AWS_ENDPOINT_URL_STS:state.endpoint};
  },
  async close(){server.closeAllConnections();server.close();await once(server,'close');tls.setDefaultCACertificates(trusted);rmSync(directory,{recursive:true,force:true});}};
 const server=createServer({key:serverKey,cert:ca},async(request,response)=>{
  const url=new URL(request.url!,'https://localhost'),query=url.searchParams;
  const signed=/Credential=([^/]+)\//.exec(request.headers.authorization??'')?.[1]??query.get('X-Amz-Credential')?.split('/')[0]??'';
  response.on('finish',()=>{if(request.url!=='/')state.answers.push(`${request.method} ${decodeURIComponent(url.pathname).slice(1)} ${response.statusCode}`);});
  // Amazon judges a key when the request arrives, however long its body then takes.
  const key=state.keys.get(signed),ended=!!key&&key.ends<=Date.now();state.onArrival?.();
  const chunks:Buffer[]=[];for await(const chunk of request)chunks.push(chunk as Buffer);let body=Buffer.concat(chunks);
  const reply=(status:number,text='')=>{response.writeHead(status,{'content-type':'application/xml'}).end(request.method==='HEAD'?undefined:text);};
  const refuse=(status:number,code:string,message=code)=>reply(status,`<Error><Code>${code}</Code><Message>${message}</Message></Error>`);
  if(url.pathname==='/'&&request.method==='POST'){
   if(state.silent)return;
   const form=new URLSearchParams(body.toString()),action=form.get('Action')!,role=form.get('RoleArn')!.split('/').pop()!,policy=form.get('Policy'),trust=state.roles.get(role)?.trust;
   const no=(why:string,code='AccessDenied')=>reply(403,`<ErrorResponse><Error><Type>Sender</Type><Code>${code}</Code><Message>${why}</Message></Error></ErrorResponse>`);
   state.asked.push({action,role,seconds:Number(form.get('DurationSeconds')??3600),policy});
   if(action==='AssumeRole'&&ended)return no('the key has ended','ExpiredToken');
   const trusted=action==='AssumeRole'?trust&&'principal' in trust&&key&&trust.principal===arn(key.role)
    :trust&&'subject' in trust&&JSON.parse(Buffer.from(form.get('WebIdentityToken')!.split('.')[1]!,'base64url').toString()).sub===trust.subject;
   if(!trusted)return no('not trusted');
   if((policy??'').length>2048)return no('policy too long');
   const id='ASIA'+randomUUID().replaceAll('-','').slice(0,16).toUpperCase(),ends=Date.now()+state.ahead+(action==='AssumeRole'?Number(form.get('DurationSeconds')??3600):state.life)*1000;
   state.keys.set(id,{role,ends,...(policy?{narrowed:JSON.parse(policy).Statement}:{})});
   return reply(200,`<${action}Response xmlns="https://sts.amazonaws.com/doc/2011-06-15/"><${action}Result><Credentials><AccessKeyId>${id}</AccessKeyId><SecretAccessKey>s</SecretAccessKey><SessionToken>t</SessionToken><Expiration>${new Date(ends).toISOString()}</Expiration></Credentials></${action}Result></${action}Response>`);
  }
  if(!key)return refuse(403,'InvalidAccessKeyId');
  if(ended)return refuse(400,'ExpiredToken');
  const path=decodeURIComponent(url.pathname).slice(1),object='arn:aws:s3:::'+path,version=query.has('versionId')?'Version':'',method=request.method!;
  const facts:Record<string,string>={'kms:ViaService':`s3.${region}.amazonaws.com`,'kms:EncryptionContext:aws:s3:arn':object};
  if(request.headers['if-none-match'])facts['s3:if-none-match']=String(request.headers['if-none-match']);
  if(query.has('prefix'))facts['s3:prefix']=query.get('prefix')!;
  const needs=!path.includes('/')||path.endsWith('/')?['s3:ListBucket']:({GET:['s3:GetObject'+version,'kms:Decrypt'],PUT:['s3:PutObject','kms:GenerateDataKey'],DELETE:['s3:DeleteObject'+version]} as Record<string,string[]>)[method];
  if(!needs)throw Error('not imitated: '+method);
  if(method==='PUT'&&request.headers['x-amz-tagging']){
   const tags=new URLSearchParams(String(request.headers['x-amz-tagging']));
   facts['s3:RequestObjectTagKeys']=[...tags.keys()].join(',');
   for(const [tag,value] of tags)facts['s3:RequestObjectTag/'+tag]=value;
   needs.push('s3:PutObjectTagging');
  }
  const may=(action:string,resource:string)=>[state.roles.get(key.role)!.rights,key.narrowed].every(rights=>!rights||allowed(rights,action,resource,facts));
  const listBucket='arn:aws:s3:::'+path.split('/')[0];
  const missing=needs.filter(action=>!path.startsWith('waitron-es-stream-')||!action.startsWith('kms:'))
    .filter(action=>!may(action,action==='s3:ListBucket'?listBucket:action.startsWith('kms:')?storageKey:object));
  state.calls.push(`${key.role} ${method} ${path} ${missing.length?'refused':'allowed'}`);
  if(missing.length)return refuse(403,'AccessDenied','not authorized to perform '+missing);
  if(needs.includes('s3:ListBucket')){
   const root=path.split('/')[0]+'/';
   const entries=[...state.files.keys()].filter(k=>k.startsWith(root+(query.get('prefix')??'')))
    .map(k=>'<Contents><Key>'+k.slice(root.length)+'</Key><LastModified>2026-01-01T00:00:00Z</LastModified></Contents>');
   return reply(200,'<ListBucketResult><IsTruncated>false</IsTruncated>'+entries.join('')+'</ListBucketResult>');
  }
  const file=state.files.get(path);
  if(method==='PUT'){
   if(request.headers['if-none-match']==='*'&&file)return refuse(412,'PreconditionFailed');
   if(request.headers['content-encoding']==='aws-chunked')body=unchunk(body);
   state.files.set(path,body);response.setHeader('etag',`"${createHash('md5').update(body).digest('hex')}"`);return reply(200);
  }
  if(method==='DELETE'){state.files.delete(path);return reply(204);}
  // Only somebody who may list the bucket is told that a file is not there.
  if(!file)return may('s3:ListBucket','arn:aws:s3:::'+path.split('/')[0])?refuse(404,'NoSuchKey'):refuse(403,'AccessDenied');
  response.writeHead(200,{'content-length':file.length}).end(file);
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');state.endpoint='https://localhost:'+(server.address() as AddressInfo).port;
 return state;
}
function unchunk(body:Buffer){
 const parts:Buffer[]=[];let at=0;
 for(;;){const end=body.indexOf('\r\n',at),size=parseInt(body.subarray(at,end).toString(),16);if(!size)return Buffer.concat(parts);parts.push(body.subarray(end+2,end+2+size));at=end+size+4;}
}
/** Only these AWS settings: an undefined one is to be taken away, so nothing on the developer's own machine can sign anything. */
export const onlyAwsSettings=(settings:Record<string,string>={}):Record<string,string|undefined>=>({...Object.fromEntries(Object.keys(process.env).filter(name=>name.startsWith('AWS_')).map(name=>[name,undefined])),
 AWS_EC2_METADATA_DISABLED:'true',AWS_CONFIG_FILE:'/dev/null',AWS_SHARED_CREDENTIALS_FILE:'/dev/null',...settings});
export async function withAwsSettings<T>(settings:Record<string,string>,run:()=>Promise<T>|T):Promise<T>{
 const wanted=onlyAwsSettings(settings),saved=Object.fromEntries(Object.keys(wanted).map(name=>[name,process.env[name]]));
 const apply=(values:Record<string,string|undefined>)=>{for(const [name,value] of Object.entries(values))if(value===undefined)delete process.env[name];else process.env[name]=value;};
 apply(wanted);
 try{return await run();}finally{apply(saved);}
}
/** Sends bytes to an upload link as a box does, and gives the answer's status. */
export function upload(url:string,bytes:Buffer,ca:string){
 return new Promise<number>((resolve,reject)=>{
  const sending=httpsRequest(url,{method:'PUT',ca,headers:{'if-none-match':'*','content-length':bytes.length}},answer=>{answer.resume();resolve(answer.statusCode!);});
  sending.on('error',reject);sending.end(bytes);
 });
}
/** Tries ten uses of a stolen key on a bucket holding snapshots/one and snapshots/two. */
export async function attempts(fake:{endpoint:string;ca:string},credentials:StorageCredentials,bucket:string){
 const client=new S3Client({endpoint:fake.endpoint,region,credentials,forcePathStyle:true,maxAttempts:1,requestHandler:{httpsAgent:new Agent({ca:fake.ca})}});
 const at=(Key:string)=>({Bucket:bucket,Key}),answers:Record<string,string>={};
 try{
  for(const [name,command] of Object.entries({
   'read copy one':new GetObjectCommand(at('snapshots/one')),
   'read copy two':new GetObjectCommand(at('snapshots/two')),
   'replace a copy, asking for a free name':new PutObjectCommand({...at('snapshots/two'),Body:'bad',IfNoneMatch:'*'}),
   'replace a copy, not asking':new PutObjectCommand({...at('snapshots/two'),Body:'bad'}),
   'store a new file, asking for a free name':new PutObjectCommand({...at('snapshots/new'),Body:'new',IfNoneMatch:'*'}),
   'store a new file, not asking':new PutObjectCommand({...at('snapshots/newer'),Body:'new'}),
   'hide a copy':new DeleteObjectCommand(at('snapshots/two')),
   'hide an upload':new DeleteObjectCommand(at('incoming/one')),
   'destroy one version':new DeleteObjectCommand({...at('snapshots/two'),VersionId:'v1'}),
   list:new ListObjectsV2Command({Bucket:bucket}),
  }))answers[name]=await client.send(command as GetObjectCommand).then(()=>'yes',(error:Error)=>error.name);
 }finally{client.destroy();}
 return answers;
}
export const everythingRefused={'read copy one':'AccessDenied','read copy two':'AccessDenied','replace a copy, asking for a free name':'AccessDenied','replace a copy, not asking':'AccessDenied','store a new file, asking for a free name':'AccessDenied','store a new file, not asking':'AccessDenied','hide a copy':'AccessDenied','hide an upload':'AccessDenied','destroy one version':'AccessDenied',list:'AccessDenied'};
