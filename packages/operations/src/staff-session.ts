import {createInterface} from 'node:readline/promises';
import {Writable} from 'node:stream';
import {cookieNames} from '../../account-http/src/cookie-names.ts';
import {boundedBody} from './bounded-body.ts';

type Terminal={ask:(prompt:string,hidden?:boolean)=>Promise<string>;close:()=>void};
export type CommandIO={args:string[];terminal:()=>Terminal|undefined;stdout:(text:string)=>void;stderr:(text:string)=>void};
export const staffToken=/^[A-Za-z0-9_-]{43}$/;
export const id=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
export const match=(value:unknown,pattern:RegExp)=>typeof value==='string'&&pattern.test(value);

export function staffCountryTarget(args:string[]){
 const options=new Map([[args[0],args[1]],[args[2],args[3]]]);
 const environment=options.get('--environment');
 if(args.length!==4||!options.has('--country-origin')||(environment!=='test'&&environment!=='production'))throw new Error();
 const origin=new URL(options.get('--country-origin')!);
 const loopback=origin.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(origin.hostname);
 if((origin.protocol!=='https:'&&!loopback)||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash)throw new Error();
 return {origin,environment};
}

export function terminal():Terminal|undefined{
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

export type StaffRequest=(path:string,data?:object,timeout?:number)=>Promise<Response>;
export async function readStaffJson(response:Response,expected:number,limit=4096):Promise<unknown>{
 try{
  if(response.status!==expected||!response.headers.get('content-type')?.startsWith('application/json'))throw new Error();
  return JSON.parse(await boundedBody(response,limit));
 }finally{await response.body?.cancel().catch(()=>{});}
}

export async function withStaffSession<T>(origin:URL,input:Terminal,action:(request:StaffRequest)=>Promise<T>):Promise<T>{
 const names=cookieNames(origin.protocol==='https:');
 let session:string|undefined,csrf:string|undefined;
 const request:StaffRequest=(path,data,timeout=45_000)=>fetch(new URL('/api/account'+path,origin),{
  method:data===undefined?'GET':'POST',redirect:'error',signal:AbortSignal.timeout(timeout),body:JSON.stringify(data),
  headers:{origin:origin.origin,'content-type':'application/json',
   ...(session&&csrf?{cookie:`${names.session}=${session}`,'x-csrf-token':csrf}:{})},
 });
 try{
  const email=await input.ask('Email: '),password=await input.ask('Password: ',true);
  let response=await request('/login',{email,password});
  if(response.status===202){
   const challenge=await readStaffJson(response,202);
   if(!object(challenge)||!match(challenge.challengeToken,staffToken)||(challenge.emailRequired===true)===(challenge.factorRequired===true))throw new Error();
   const challengeToken=challenge.challengeToken;
   if(challenge.emailRequired===true){
    const code=await input.ask('Email code: ',true);
    response=await request('/login/email',{challengeToken,code});
   }else{
    const code=await input.ask('Authenticator code: ',true);
    response=await request('/login/factor',{challengeToken,proof:{kind:'totp',code}});
   }
  }
  const cookies=new Map(response.headers.getSetCookie().map(line=>{
   const [pair]=line.split(';',1),equals=pair!.indexOf('=');
   return [pair!.slice(0,equals),pair!.slice(equals+1)];
  }));
  session=cookies.get(names.session);csrf=cookies.get(names.csrf);
  const signedIn=await readStaffJson(response,200);
  if(!object(signedIn)||!match(signedIn.accountId,id)||!match(session,staffToken)||!match(csrf,staffToken))throw new Error();
  return await action(request);
 }finally{
  input.close();
  if(match(session,staffToken)&&match(csrf,staffToken)){
   try{await (await request('/logout',{},3000)).body?.cancel();}catch{}
  }
 }
}
