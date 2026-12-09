// The selected historical checkout supplies the application and SQL. This current
// deployment wrapper supplies the startup gate missing from historical releases.
import {spawn} from 'node:child_process';
import {checkConsumerDatabase} from './runtime.mjs';
let child;
let stopping=false;
const shutdown=signal=>{
 stopping=true;
 child?.kill(signal);
};
process.once('SIGTERM',shutdown);process.once('SIGINT',shutdown);
try{
 if(!process.env.DATABASE_URL||process.argv.length<3)throw Error();
 await checkConsumerDatabase(process.env.DATABASE_URL,process.cwd());
 if(!stopping){
  child=spawn(process.execPath,process.argv.slice(2),{env:process.env,stdio:'inherit'});
  process.exitCode=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',code=>resolve(code??1));});
 }
}catch(error){console.error(error?.message==='schema_incompatible'?'Consumer refused: schema_incompatible':'Consumer failed: check configuration and database');process.exitCode=1;}
finally{process.removeListener('SIGTERM',shutdown);process.removeListener('SIGINT',shutdown);}
