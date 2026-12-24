import {execFileSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {Pool} from 'pg';
import {switchChecker,type BuiltChecker} from './checker-switch.ts';

const run=(command:string,args:string[])=>execFileSync(command,args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:60000}).trim();
const [version='',...extra]=process.argv.slice(2),{WAITRON_CHECKOUT,DATABASE_URL}=process.env;

function commit():string|undefined{
 const ref=/^v(0|[1-9]\d*)(\.(0|[1-9]\d*)){2}(-(alpha|beta|rc)\.(0|[1-9]\d*))?$/.test(version)?'refs/tags/'+version:/^[a-f0-9]{40}$/.test(version)?version:undefined;
 if(ref)try{return run('git',['--no-replace-objects','-C',WAITRON_CHECKOUT!,'rev-parse','--verify','--quiet',ref+'^{commit}']);}catch{}
 return undefined;
}
function build(revision:string):BuiltChecker{
 const tag='waitron-backup-verifier:'+revision;
 try{
  execFileSync(process.execPath,[fileURLToPath(new URL('../../../scripts/build-backup-verifier.mjs',import.meta.url)),'--commit',revision],{stdio:['ignore','inherit','inherit'],env:{...process.env,CLOUD_VERIFIER_IMAGE:tag}});
 }catch{throw Error(`The checker for ${version} could not be built`);}
 const image=run('docker',['image','inspect','--format','{{.Id}}',tag]);
 return {revision,image,description:run('docker',['run','--rm','--network','none','--entrypoint','cat',image,'/verifier/target.json'])};
}
// Ctrl-C or a closed input answers nothing, which is not yes.
const ask=(question:string)=>new Promise<string>(resolve=>{
 const input=createInterface({input:process.stdin,output:process.stdout});
 input.once('close',()=>resolve(''));
 input.question(question,answer=>{resolve(answer);input.close();});
});

const revision=commit();
if(extra.length||!WAITRON_CHECKOUT||!DATABASE_URL||!process.env.NODE_AUTH_TOKEN){
 console.error('Needs one Waitron version, WAITRON_CHECKOUT, DATABASE_URL and NODE_AUTH_TOKEN\nNothing changed.');process.exitCode=1;
}else if(!revision){
 console.error(`Unknown Waitron version: ${version}\nNothing changed.`);process.exitCode=1;
}else{
 // An idle connection can drop during a long build, so every query opens its own.
 const pool=new Pool({connectionString:DATABASE_URL,max:1,maxUses:1,connectionTimeoutMillis:5000,statement_timeout:30000});
 pool.on('error',()=>{});
 if(!await switchChecker(pool,()=>build(revision),ask,(line,failed)=>(failed?console.error:console.log)(line)))process.exitCode=1;
 await pool.end();
}
