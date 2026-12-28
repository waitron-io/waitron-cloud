import {isDeepStrictEqual} from 'node:util';
import type {Pool} from 'pg';
import {transaction} from '@waitron-cloud/registration';
import {snapshotRecoveryTarget} from './recovery-v2.ts';
import {setVerificationPolicy} from './verification-admission.ts';
import {parseBackupVerificationJson,type BackupVerificationTarget} from './verification-protocol.ts';

const otherFields={packageVersion:'package version',requires:'required modules',migrationTable:'migration table',semanticsVersion:'check version',policyDigest:'data checks'} as const;
export interface BuiltChecker {description:string;image:string;revision:string}

/** One line per difference, in module order. An empty list means the modules are the same. */
export function checkerDifferences(current:BackupVerificationTarget|null,next:BackupVerificationTarget):string[]{
 const before=new Map((current?.modules??[]).map(module=>[module.name,module])),after=new Map(next.modules.map(module=>[module.name,module]));
 return [...new Set([...before.keys(),...after.keys()])].sort().flatMap(name=>{
  const old=before.get(name),now=after.get(name);
  if(!old)return [`${name}: added (database number ${now!.schema})`];
  if(!now)return [`${name}: removed (database number ${old.schema})`];
  const lines:string[]=[];
  if(now.schema!==old.schema)lines.push(`${name}: ${now.schema>old.schema?'higher':'lower'} database number, ${old.schema} to ${now.schema}`);
  else if(now.migrationDigest!==old.migrationDigest)lines.push(`${name}: same database number (${now.schema}), changed contents`);
  const other=(Object.keys(otherFields) as (keyof typeof otherFields)[]).filter(field=>!isDeepStrictEqual(old[field],now[field])).map(field=>otherFields[field]);
  if(other.length)lines.push(`${name}: changed ${other.join(', ')}`);
  return lines;
 });
}

function read({description,revision}:BuiltChecker):BackupVerificationTarget{
 try{
  // The image's text is indented; the boxes' limit is on compact text.
  const target=snapshotRecoveryTarget(parseBackupVerificationJson(description,65536));
  if(target.runtime.revision===revision)return target;
 }catch{}
 throw Error('The built checker’s description is not valid');
}

/** Builds a checker and, after a typed yes, saves it release ready. False means it failed. */
export async function switchChecker(pool:Pool,build:()=>BuiltChecker|Promise<BuiltChecker>,ask:(question:string)=>Promise<string>,print:(line:string,failed?:boolean)=>void):Promise<boolean>{
 let written=false;
 try{
  // A wrong database fails here, not after a build of several minutes.
  await pool.query('SELECT 1 FROM backup_verification_policy');
  const built=await build(),target=read(built),image='local.waitron-verifier@'+built.image;
  const {rows:[current]}=await pool.query('SELECT revision,target,verifier_image,release_ready FROM backup_verification_policy WHERE id=1');
  print(current?.target?`Checker in use: ${current.target.runtime.release}, ${current.verifier_image}`:'No checker is in use.');
  print(`Built checker: ${target.runtime.release}, ${image}`);
  if(current?.target&&current.verifier_image===image&&isDeepStrictEqual(current.target,target)){
   if(current.release_ready){print('This checker is already in use. Nothing changed.');return true;}
   print('The checker in use is not release ready.');
  }
  const differences=checkerDifferences(current?.target??null,target);
  for(const line of differences.length?differences:['No module differs.'])print(line);
  if((await ask('After a switch every copy is checked again, and none is offered for a restore from Cloud until it has passed.\nType yes to switch: ')).trim()!=='yes'){
   print('Nothing changed.');return true;
  }
  await transaction(pool,async client=>{
   const {rows:[locked]}=await client.query('SELECT revision FROM backup_verification_policy WHERE id=1 FOR UPDATE');
   if(locked?.revision!==current?.revision)throw Error('The checker in use changed before this answer');
   await setVerificationPolicy(client,target,image,true);
   written=true;
  });
  print('Switched. The built checker is in use and release ready.');
  return true;
 }catch(error){
  const {message,code}=error as Error&{code?:string};
  // A database error's own message can name its host, user or database.
  print(code?`A command or the database failed (${code})`:message||'Unknown failure',true);
  // A connection lost during the commit leaves the result unknown.
  print(written?'The database did not confirm the switch.':'Nothing changed.',true);
  return false;
 }
}
