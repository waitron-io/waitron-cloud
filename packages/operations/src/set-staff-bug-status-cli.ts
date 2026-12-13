import {BoxErrorReportError,parseBoxReportVersion} from '../../registration/src/box-error-reports.ts';
import {id,match,object,readStaffJson,staffCountryTarget,staffToken,terminal,withStaffSession,type CommandIO} from './staff-session.ts';

class StaffStatusRefusal extends Error {}

async function checkProof(response:Response){
 const {status}=response;
 await response.body?.cancel();
 if(status===204)return;
 if(status===401)throw new StaffStatusRefusal('Staff sign-in expired.');
 if(status===403)throw new StaffStatusRefusal('Staff sign-in was not confirmed.');
 throw new Error();
}

export async function main(io:CommandIO):Promise<number>{
 const refuse=(message:string)=>{io.stderr(message+'\n');return 1;};
 const invalid='Staff bug status requires a country origin, environment, venue, box, report and status.';
 let target:ReturnType<typeof staffCountryTarget>;
 try{target=staffCountryTarget(io.args.slice(0,4));}
 catch{return refuse(invalid);}
 if(target.environment==='production')return refuse('Staff bug status is unavailable in production.');
 const [venueId,installationId,reportId,status,fixedVersion,...extra]=io.args.slice(4);
 if(![venueId,installationId,reportId].every(value=>match(value,id))||extra.length
  ||(status!=='open'&&status!=='in_progress'&&status!=='fixed'))return refuse(invalid);
 if(status==='fixed'){
  try{parseBoxReportVersion(fixedVersion);}
  catch(error){
   if(error instanceof BoxErrorReportError)return refuse('Fixed status requires a valid release version.');
   throw error;
  }
 }else if(fixedVersion!==undefined)return refuse(invalid);

 const input=io.terminal();
 if(!input)return refuse('Staff sign-in requires a terminal.');
 try{
  return await withStaffSession(target.origin,input,async request=>{
   const options=await readStaffJson(await request('/action-proof'),200);
   if(!object(options)||!Array.isArray(options.methods))throw new Error();
   if(options.methods.includes('app')){
    const code=await input.ask('New authenticator code: ',true);
    await checkProof(await request('/action-proof/factor',{kind:'totp',code}));
   }else if(options.methods.includes('email')){
    const challenge=await readStaffJson(await request('/action-proof/email',{}),200);
    if(!object(challenge)||!match(challenge.challengeToken,staffToken))throw new Error();
    const code=await input.ask('Email code: ',true);
    await checkProof(await request('/action-proof/email/verify',{challengeToken:challenge.challengeToken,code}));
   }else throw new StaffStatusRefusal('Staff sign-in was not confirmed.');

   const result=await request('/operator/venues/reports/status',{
    venueId,installationId,reportId,status,...(fixedVersion===undefined?{}:{fixedVersion}),
   });
   const {status:code}=result;
   const reply=await readStaffJson(result,code);
   if(object(reply)){
    if(code===404&&reply.error==='not_found')throw new StaffStatusRefusal('Sent report not found.');
    if(code===403&&reply.error==='proof_required')throw new StaffStatusRefusal('Staff sign-in check expired.');
    if(code===401&&reply.error==='unauthenticated')throw new StaffStatusRefusal('Staff sign-in expired.');
    if(code===200&&reply.status===status&&reply.fixedVersion===(fixedVersion??null)&&Object.keys(reply).length===2){
     io.stdout(JSON.stringify({status,fixedVersion:fixedVersion??null})+'\n');
     return 0;
    }
   }
   throw new Error();
  });
 }catch(error){return refuse(error instanceof StaffStatusRefusal?error.message:'Request unsuccessful, please try again.');}
}

if(import.meta.main)process.exitCode=await main({args:process.argv.slice(2),terminal,
 stdout:text=>process.stdout.write(text),stderr:text=>process.stderr.write(text)});
