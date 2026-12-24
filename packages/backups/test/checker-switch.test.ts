import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {after,before,beforeEach,test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {Pool} from 'pg';
import {transaction} from '@waitron-cloud/registration';
import {migrate} from '../../registration/src/migrate.ts';
import {resetSchema} from '../../registration/test/fixtures/reset-schema.ts';
import {checkerDifferences,switchChecker,type BuiltChecker} from '../src/checker-switch.ts';
import {setVerificationPolicy} from '../src/verification-admission.ts';
import {validateBackupVerificationTarget,type BackupVerificationTarget} from '../src/verification-protocol.ts';

const fixture=async(name:string)=>validateBackupVerificationTarget(JSON.parse(await readFile(new URL('fixtures/'+name,import.meta.url),'utf8')));
const older=await fixture('verification-target-a850.json'),newer=await fixture('verification-target-ec91.json');
const oldImage='sha256:'+'1'.repeat(64),newImage='sha256:'+'2'.repeat(64);
const schema='checker_switch_'+randomUUID().replaceAll('-','');
const admin=new Pool({connectionString:process.env.TEST_DATABASE_URL});
const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL,options:'-c search_path='+schema});
before(async()=>{await admin.query('CREATE SCHEMA '+schema);await migrate(pool);});
after(async()=>{await pool.end();await admin.query('DROP SCHEMA '+schema+' CASCADE');await admin.end();});
beforeEach(async()=>{await resetSchema(pool);await use(older,oldImage);});
const use=(target:BackupVerificationTarget,image:string,ready=true)=>transaction(pool,c=>setVerificationPolicy(c,target,'local.waitron-verifier@'+image,ready));
const policy=async()=>(await pool.query('SELECT * FROM backup_verification_policy')).rows[0];
const built=(target:BackupVerificationTarget=newer,image=newImage):BuiltChecker=>({description:JSON.stringify(target),image,revision:target.runtime.revision});
async function run(build:()=>BuiltChecker,answer:string|(()=>Promise<string>)='yes'){
 const lines:string[]=[];let asked=0;
 const ok=await switchChecker(pool,build,async()=>{asked++;return typeof answer==='string'?answer:answer();},line=>lines.push(line));
 return {ok,asked,text:lines.join('\n')};
}

test('yes saves the built checker as the one in use, release ready',async()=>{
 const before=await policy(),result=await run(()=>built());
 assert.equal(result.ok,true);assert.equal(result.asked,1);
 const saved=await policy();
 assert.deepEqual(saved.target,newer);assert.equal(saved.verifier_image,'local.waitron-verifier@'+newImage);
 assert.equal(saved.release_ready,true);assert.equal(Number(saved.revision),Number(before.revision)+1);
});

test('the first checker of a new database can be saved',async()=>{
 await resetSchema(pool);
 await pool.query('UPDATE backup_verification_policy SET revision=0,target=NULL,verifier_image=NULL,release_ready=false');
 const result=await run(()=>built());
 assert.equal(result.ok,true);assert.match(result.text,/^No checker is in use\.$/m);
 assert.deepEqual((await policy()).target,newer);
});

for(const answer of ['','no','y','Yes','yes please'])test('the answer '+JSON.stringify(answer)+' changes nothing',async()=>{
 const before=await policy(),result=await run(()=>built(),answer);
 assert.equal(result.asked,1);assert.match(result.text,/Nothing changed\.$/);assert.deepEqual(await policy(),before);
});

test('a failed build and an invalid description change nothing, say what failed and never ask',async()=>{
 const before=await policy();
 const cases:[()=>BuiltChecker,RegExp][]=[
  [()=>{throw Error('The checker could not be built');},/^The checker could not be built$/m],
  [()=>({...built(),description:'not json'}),/^The built checker’s description is not valid$/m],
  [()=>({...built(),description:JSON.stringify({...newer,digest:'0'.repeat(64)})}),/^The built checker’s description is not valid$/m],
  [()=>({...built(),revision:'0'.repeat(40)}),/^The built checker’s description is not valid$/m],
 ];
 for(const [build,failure] of cases){
  const result=await run(build);
  assert.equal(result.ok,false);assert.equal(result.asked,0);
  assert.match(result.text,failure);assert.match(result.text,/Nothing changed\.$/);assert.deepEqual(await policy(),before);
 }
});

test('a refused save changes nothing',async()=>{
 const before=await policy(),result=await run(()=>built(newer,'not-an-image'));
 assert.equal(result.ok,false);assert.match(result.text,/Nothing changed\.$/);assert.deepEqual(await policy(),before);
});

test('a checker somebody else saved while this one waited for an answer is kept',async()=>{
 const result=await run(()=>built(),async()=>{await use(older,'sha256:'+'3'.repeat(64));return 'yes';});
 assert.equal(result.ok,false);
 assert.match(result.text,/^The checker in use changed before this answer$/m);
 assert.equal((await policy()).verifier_image,'local.waitron-verifier@sha256:'+'3'.repeat(64));
});

test('the same description and image change nothing and say so without asking',async()=>{
 const before=await policy(),result=await run(()=>built(older,oldImage));
 assert.equal(result.ok,true);assert.equal(result.asked,0);
 assert.match(result.text,/^This checker is already in use\. Nothing changed\.$/m);assert.deepEqual(await policy(),before);
});

test('the same checker saved as not release ready is offered again and saved release ready',async()=>{
 await use(older,oldImage,false);
 const result=await run(()=>built(older,oldImage));
 assert.equal(result.asked,1);assert.match(result.text,/^The checker in use is not release ready\.$/m);assert.equal((await policy()).release_ready,true);
});

test('the differences name every kind of change once',()=>{
 const module=(name:string,schema:number,migrationDigest='a',extra={})=>({name,packageVersion:'0.0.0',requires:{},schema,migrationTable:'t_'+name,migrationDigest,semanticsVersion:1,policyDigest:'p',...extra});
 const target=(modules:unknown[])=>({modules}) as unknown as BackupVerificationTarget;
 assert.deepEqual(checkerDifferences(
  target([module('gone',2),module('lower',3),module('raised',1),module('rewritten',1),module('rules',1),module('same',1)]),
  target([module('lower',2,'b'),module('new',1),module('raised',2,'b'),module('rewritten',1,'b'),module('rules',1,'a',{policyDigest:'q'}),module('same',1)]),
 ),[
  'gone: removed (database number 2)',
  'lower: lower database number, 3 to 2',
  'new: added (database number 1)',
  'raised: higher database number, 1 to 2',
  'rewritten: same database number (1), changed contents',
  'rules: changed data checks',
 ]);
 assert.deepEqual(checkerDifferences(older,older),[]);
});

test('the command refuses an unknown version before building anything',async()=>{
 const root=fileURLToPath(new URL('../../../',import.meta.url)),before=await policy();
 for(const version of ['v999.0.0','HEAD']){
  const result=await new Promise<{code:unknown;stderr:string}>(done=>execFile(process.execPath,[root+'packages/backups/src/checker-switch-cli.ts',version],{
   env:{...process.env,WAITRON_CHECKOUT:root,NODE_AUTH_TOKEN:'synthetic',DATABASE_URL:process.env.TEST_DATABASE_URL,PGOPTIONS:'-c search_path='+schema},
  },(error,_out,stderr)=>done({code:error?.code,stderr})));
  assert.equal(result.code,1);assert.equal(result.stderr,`Unknown Waitron version: ${version}\nNothing changed.\n`);
 }
 assert.deepEqual(await policy(),before);
});
