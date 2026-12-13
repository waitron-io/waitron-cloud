import {createInterface} from 'node:readline/promises';
import {Writable} from 'node:stream';
import {cookieNames} from '../../account-http/src/cookie-names.ts';
import {boundedBody} from './bounded-body.ts';

type Terminal={ask:(prompt:string,hidden?:boolean)=>Promise<string>;close:()=>void};
type CommandIO={args:string[];terminal:()=>Terminal|undefined;stdout:(text:string)=>void;stderr:(text:string)=>void};
const token=/^[A-Za-z0-9_-]{43}$/;
const id=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const version=/^\d+\.\d+\.\d+$/;
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const match=(value:unknown,pattern:RegExp)=>typeof value==='string'&&pattern.test(value);
const date=(value:unknown)=>typeof value==='string'&&Number.isFinite(Date.parse(value));
function fullReport(value:unknown){
 return object(value)&&Object.keys(value).length===3&&value.environment==='test'
  &&Array.isArray(value.reports)&&value.reports.length<=100&&value.reports.every(report=>object(report)
   &&Object.keys(report).length===9&&match(report.installationId,id)&&match(report.venueId,id)&&match(report.reportId,id)
   &&match(report.version,version)&&date(report.reportedAt)&&date(report.receivedAt)&&object(report.details)
   &&Array.isArray(report.codes)&&report.codes.length<=8&&report.codes.every(code=>typeof code==='string')
   &&(report.description===null||typeof report.description==='string'))
  &&Array.isArray(value.groups)&&value.groups.length<=800&&value.groups.every(group=>object(group)
   &&Object.keys(group).length===4&&typeof group.code==='string'&&match(group.version,version)
   &&match(group.automaticOccurrences,/^\d+$/)&&Number.isSafeInteger(group.staffReports)&&Number(group.staffReports)>0);
}

function terminal():Terminal|undefined{
 if(!process.stdin.isTTY||!process.stderr.isTTY)return;
 let muted=false;
 const output=new Writable({write(chunk,_encoding,done){
  if(muted)done();else process.stderr.write(chunk,done);
 }});
 const rl=createInterface({input:process.stdin,output,terminal:true});
 const control=new AbortController();
 rl.once('close',()=>control.abort());
 rl.on('SIGINT',()=>rl.close());
 return {async ask(prompt,hidden=false){
  if(!hidden)return rl.question(prompt,{signal:control.signal});
  process.stderr.write(prompt);
  muted=true;
  try{return await rl.question('',{signal:control.signal});}
  finally{muted=false;process.stderr.write('\n');}
 },close:()=>rl.close()};
}

export async function main(io:CommandIO):Promise<number>{
 const refuse=(message:string)=>{io.stderr(message+'\n');return 1;};
 const args=new Map([[io.args[0],io.args[1]],[io.args[2],io.args[3]]]);
 const environment=args.get('--environment');
 let origin:URL;
 try{
  if(io.args.length!==4||!args.has('--country-origin')||(environment!=='test'&&environment!=='production'))throw new Error();
  origin=new URL(args.get('--country-origin')!);
  const loopback=origin.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(origin.hostname);
  if((origin.protocol!=='https:'&&!loopback)||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash)throw new Error();
 }catch{return refuse('Staff reports require --country-origin and --environment test or production.');}
 if(environment==='production')return refuse('Staff reports are unavailable in production.');
 const input=io.terminal();
 if(!input)return refuse('Staff report sign-in requires a terminal.');
 const names=cookieNames(origin.protocol==='https:');
 let session:string|undefined,csrf:string|undefined;
 const post=(path:string,data:object,timeout=45_000)=>fetch(new URL('/api/account'+path,origin),{
  method:'POST',redirect:'error',signal:AbortSignal.timeout(timeout),body:JSON.stringify(data),
  headers:{origin:origin.origin,'content-type':'application/json',
   ...(session&&csrf?{cookie:`${names.session}=${session}`,'x-csrf-token':csrf}:{})},
 });
 async function read(response:Response,expected:number,limit=4096):Promise<unknown>{
  try{
   if(response.status!==expected||!response.headers.get('content-type')?.startsWith('application/json'))throw new Error();
   return JSON.parse(await boundedBody(response,limit));
  }finally{await response.body?.cancel().catch(()=>{});}
 }
 try{
  const email=await input.ask('Email: '),password=await input.ask('Password: ',true);
  let response=await post('/login',{email,password});
  if(response.status===202){
   const challenge=await read(response,202);
   if(!object(challenge)||!match(challenge.challengeToken,token)||(challenge.emailRequired===true)===(challenge.factorRequired===true))throw new Error();
   const challengeToken=challenge.challengeToken;
   if(challenge.emailRequired===true){
    const code=await input.ask('Email code: ',true);
    response=await post('/login/email',{challengeToken,code});
   }else{
    const code=await input.ask('Authenticator code: ',true);
    response=await post('/login/factor',{challengeToken,proof:{kind:'totp',code}});
   }
  }
  const cookies=new Map(response.headers.getSetCookie().map(line=>{
   const [pair]=line.split(';',1),equals=pair!.indexOf('=');
   return [pair!.slice(0,equals),pair!.slice(equals+1)];
  }));
  session=cookies.get(names.session);csrf=cookies.get(names.csrf);
  const signedIn=await read(response,200);
  if(!object(signedIn)||!match(signedIn.accountId,id)||!match(session,token)||!match(csrf,token))throw new Error();
  const result=await read(await post('/operator/venues/reports/find',{environment}),200,2*1024*1024);
  if(!fullReport(result))throw new Error();
  io.stdout(JSON.stringify(result).replace(/[\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu,
   character=>'\\u'+character.charCodeAt(0).toString(16).padStart(4,'0'))+'\n');
  return 0;
 }catch{return refuse('Staff report read failed.');}
 finally{
  input.close();
  if(match(session,token)&&match(csrf,token)){
   try{await (await post('/logout',{},3000)).body?.cancel();}catch{}
  }
 }
}

if(import.meta.main)process.exitCode=await main({args:process.argv.slice(2),terminal,
 stdout:text=>process.stdout.write(text),stderr:text=>process.stderr.write(text)});
