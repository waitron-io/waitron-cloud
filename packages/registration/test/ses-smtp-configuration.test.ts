import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync,spawnSync} from 'node:child_process';
import {registerHooks} from 'node:module';
import * as configured from '../src/configured-mailer.ts';
import {feedbackFixture} from './fixtures/ses-feedback.ts';

test('SES configuration files require independent qualification and retained recipient keys',()=>{
 const read=(configured as any).configuredSesHandoff;
 assert.equal(typeof read,'function','missing closed SES configuration loader');
 const original=process.env,directory=mkdtempSync(join(tmpdir(),'ses-config-')),path=join(directory,'config.json');
 try{
  const f=feedbackFixture();writeFileSync(path,JSON.stringify(f.input));
  process.env={CLOUD_MAIL_TRANSPORT:'smtp',CLOUD_MAIL_PROVIDER:'ses',CLOUD_SES_FEEDBACK_CONFIG_FILE:path,
   CLOUD_MAIL_RECIPIENT_ACTIVE_KEY_ID:'v1',CLOUD_MAIL_RECIPIENT_KEYS:JSON.stringify({v1:'11'.repeat(32)})};
  assert.throws(()=>read(),/Invalid SES mail configuration/);
  const handoff=read(f.policy);
  assert.equal(handoff.config.configurationSet,'transactional');assert.equal(handoff.config.scope.region,'eu-north-1');
  assert.deepEqual(handoff.recipientKeys,{activeKeyId:'v1',keys:{v1:'11'.repeat(32)}});
  process.env.CLOUD_MAIL_PROVIDER='generic';assert.throws(()=>configured.configuredAccountMailer(handoff),/Invalid email transport configuration/);
  process.env.CLOUD_MAIL_PROVIDER='ses';process.env.CLOUD_MAIL_TRANSPORT='local';assert.throws(()=>configured.configuredAccountMailer(handoff),/Invalid SES mail configuration/);
  process.env.CLOUD_MAIL_TRANSPORT='smtp';
  for(const field of ['CLOUD_SES_FEEDBACK_CONFIG_FILE','CLOUD_MAIL_RECIPIENT_KEYS','CLOUD_MAIL_RECIPIENT_ACTIVE_KEY_ID']){
   const saved=process.env[field];delete process.env[field];assert.throws(()=>read(f.policy),/Invalid SES mail configuration/);process.env[field]=saved;
  }
  for(const keys of ['[]','{}','null','{"v1":"bad"}','{"other":"'+'11'.repeat(32)+'"}']){
   process.env.CLOUD_MAIL_RECIPIENT_KEYS=keys;assert.throws(()=>read(f.policy),/Invalid SES mail configuration/);
  }
  process.env.CLOUD_MAIL_RECIPIENT_KEYS=JSON.stringify({v1:'11'.repeat(32)});
  writeFileSync(path,JSON.stringify({...f.input,policy:f.policy}));assert.throws(()=>read(),/Invalid SES mail configuration/);
  writeFileSync(path,JSON.stringify(f.input).padEnd(65537,' '));assert.throws(()=>read(f.policy),/Invalid SES mail configuration/);
  const venueOnly=feedbackFixture('eu-north-1',['venue-email']);
  writeFileSync(path,JSON.stringify(venueOnly.input));assert.throws(()=>read(venueOnly.policy),/Invalid SES mail configuration/);
  process.env.CLOUD_MAIL_TRANSPORT='local';assert.throws(()=>read(f.policy),/Invalid SES mail configuration/);
 }finally{process.env=original;rmSync(directory,{recursive:true,force:true});}
});

// A separate copy of the worker's loader keeps its default policy; only the approved fingerprint is the fixture's.
async function parisLoader():Promise<typeof configured>{
 const loader=new URL('../src/configured-mailer.ts?paris-fixture',import.meta.url).href;
 const pinned=new URL('../src/ses-feedback-pinned-policy.ts',import.meta.url).href;
 const hooks=registerHooks({resolve(specifier,context,next){
  if(context.parentURL===loader&&specifier==='./ses-feedback-pinned-policy.ts')return {
   url:'data:text/javascript,'+encodeURIComponent(`import {spainAccountMailPolicy as real} from ${JSON.stringify(pinned)};
    export const spainAccountMailPolicy=input=>real(input,'63e07fe5c53504c58bcfeef73a2a64f0ca1e33349cc5beb9625a1cd4dc9e45be');`),shortCircuit:true};
  return next(specifier,context);
 }});
 try{return await import(loader);}finally{hooks.deregister();}
}

async function parisWorker(t:{after(run:()=>void):void}){
 const {configuredSesHandoff}=await parisLoader();
 const original=process.env,directory=mkdtempSync(join(tmpdir(),'ses-paris-')),path=join(directory,'config.json');
 t.after(()=>{process.env=original;rmSync(directory,{recursive:true,force:true});});
 process.env={CLOUD_MAIL_TRANSPORT:'smtp',CLOUD_MAIL_PROVIDER:'ses',CLOUD_SES_FEEDBACK_CONFIG_FILE:path,
  CLOUD_MAIL_RECIPIENT_ACTIVE_KEY_ID:'v1',CLOUD_MAIL_RECIPIENT_KEYS:JSON.stringify({v1:'11'.repeat(32)})};
 return {input:feedbackFixture('eu-west-3').input,read(settings:unknown){
  writeFileSync(path,JSON.stringify(settings));
  return configuredSesHandoff();
 }};
}

test('the live worker accepts the approved Paris file',async t=>{
 const {input,read}=await parisWorker(t);
 const {config}=read(input)!;
 assert.equal(config.scope.region,'eu-west-3');assert.equal(config.smtpHost,'email-smtp.eu-west-3.amazonaws.com');
 assert.deepEqual(config.purposes,['cloud-account-email']);
});

test('the live worker refuses the Paris file with one changed value',async t=>{
 const {input,read}=await parisWorker(t);
 assert.throws(()=>read({...input,topicArn:input.topicArn+'-other'}),/^Error: Invalid SES mail configuration$/);
});

test('SES provider selection cannot fall back to local or generic SMTP',()=>{
 const original=process.env;
 try{
  for(const mode of ['local','smtp',undefined]){
   process.env={CLOUD_MAIL_PROVIDER:'ses',...(mode?{CLOUD_MAIL_TRANSPORT:mode}:{})};
   assert.throws(()=>configured.configuredAccountMailer(),/Invalid SES mail configuration/);
  }
  process.env={CLOUD_MAIL_PROVIDER:'unknown'};assert.throws(()=>configured.configuredAccountMailer(),/Invalid email transport configuration/);
 }finally{process.env=original;}
});

test('a named-pipe configuration refuses without blocking worker startup',()=>{
 const directory=mkdtempSync(join(tmpdir(),'ses-config-pipe-')),path=join(directory,'config');
 try{
  execFileSync('mkfifo',[path]);
  const result=spawnSync(process.execPath,['--input-type=module','-e',`
   import {configuredSesHandoff} from './src/configured-mailer.ts';
   import {feedbackFixture} from './test/fixtures/ses-feedback.ts';
   try{configuredSesHandoff(feedbackFixture().policy);process.exitCode=2;}
   catch(error){if(error.message!=='Invalid SES mail configuration')process.exitCode=3;}
  `],{timeout:2000,killSignal:'SIGKILL',encoding:'utf8',env:{...process.env,CLOUD_MAIL_TRANSPORT:'smtp',CLOUD_MAIL_PROVIDER:'ses',CLOUD_SES_FEEDBACK_CONFIG_FILE:path,CLOUD_MAIL_RECIPIENT_ACTIVE_KEY_ID:'v1',CLOUD_MAIL_RECIPIENT_KEYS:JSON.stringify({v1:'11'.repeat(32)})}});
  assert.equal(result.status,0,'configuration pipe blocked or failed without its fixed refusal');
  assert.equal(result.stdout,'');assert.equal(result.stderr,'');
 }finally{rmSync(directory,{recursive:true,force:true});}
});
