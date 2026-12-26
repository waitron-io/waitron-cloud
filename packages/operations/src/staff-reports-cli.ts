import {id,match,object,readStaffJson,staffCountryTarget,terminal,withStaffSession,type CommandIO} from './staff-session.ts';

const version=/^\d+\.\d+\.\d+$/;
const date=(value:unknown)=>typeof value==='string'&&Number.isFinite(Date.parse(value));
function fullReport(value:unknown){
 return object(value)&&Object.keys(value).length===4&&value.environment==='test'
  &&Array.isArray(value.automaticCodes)&&value.automaticCodes.length<=100&&value.automaticCodes.every(item=>object(item)
   &&Object.keys(item).length===3&&typeof item.code==='string'&&date(item.lastSeen)
   &&Number.isSafeInteger(item.restaurants)&&Number(item.restaurants)>0)
  &&Array.isArray(value.reports)&&value.reports.length<=100&&value.reports.every(report=>object(report)
   &&Object.keys(report).length===9&&match(report.installationId,id)&&match(report.venueId,id)&&match(report.reportId,id)
   &&match(report.version,version)&&date(report.reportedAt)&&date(report.receivedAt)&&object(report.details)
   &&Array.isArray(report.codes)&&report.codes.length<=8&&report.codes.every(code=>typeof code==='string')
   &&(report.description===null||typeof report.description==='string'))
  &&Array.isArray(value.groups)&&value.groups.length<=800&&value.groups.every(group=>object(group)
   &&Object.keys(group).length===4&&typeof group.code==='string'&&match(group.version,version)
   &&match(group.automaticOccurrences,/^\d+$/)&&Number.isSafeInteger(group.staffReports)&&Number(group.staffReports)>0);
}

export async function main(io:CommandIO):Promise<number>{
 const refuse=(message:string)=>{io.stderr(message+'\n');return 1;};
 let target:ReturnType<typeof staffCountryTarget>;
 try{target=staffCountryTarget(io.args);}
 catch{return refuse('Staff reports require --country-origin and --environment test or production.');}
 if(target.environment==='production')return refuse('Staff reports are unavailable in production.');
 const input=io.terminal();
 if(!input)return refuse('Staff report sign-in requires a terminal.');
 try{
  return await withStaffSession(target.origin,input,async request=>{
   const result=await readStaffJson(await request('/operator/venues/reports/find',{environment:target.environment}),200,2*1024*1024);
   if(!fullReport(result))throw new Error();
   io.stdout(JSON.stringify(result).replace(/[\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu,
    character=>'\\u'+character.charCodeAt(0).toString(16).padStart(4,'0'))+'\n');
   return 0;
  });
 }catch{return refuse('Staff report read failed.');}
}

if(import.meta.main)process.exitCode=await main({args:process.argv.slice(2),terminal,
 stdout:text=>process.stdout.write(text),stderr:text=>process.stderr.write(text)});
