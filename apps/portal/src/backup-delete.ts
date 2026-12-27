import type {Copy} from './locale.ts';
import type {BackupPointView} from './backup-types.ts';
/** What the delete window asked about. The order sends `ids` and nothing else, and no later list changes them. */
export interface BackupDeletion {
 ids:string[];
 /** The list as it stood when `ids` was fixed. */
 points:BackupPointView[];
 error?:keyof Copy;
 sending?:boolean;
 notice?:keyof Copy;
 codeError?:keyof Copy;
 passkeyFailed?:boolean;
 /** Every backup asked about went into use, so there is nothing left to press. */
 blocked?:boolean;
}
export const canTick=(p:BackupPointView)=>!p.deleting&&p.protection!=='recovery';
export function deletionOutcome({ids,points}:BackupDeletion){
 const verified=points.filter(p=>p.verification==='verified'&&!p.deleting&&!p.practiceUntil),newest=verified[0];
 return {count:ids.length,only:ids.length===1?points.find(p=>p.id===ids[0]):undefined,
  newest:newest&&ids.includes(newest.id)?{left:verified.find(p=>!ids.includes(p.id))}:undefined};
}
