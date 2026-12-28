import type {Copy} from './locale.ts';
import type {BackupPointView} from './backup-types.ts';
/**
 * What the delete window asked about. The order sends these `ids`. A later list changes them only after Cloud refused
 * the order because a backup is in use.
 */
export interface BackupDeletion {
 ids:string[];
 /** The list as it stood when `ids` was fixed. */
 points:BackupPointView[];
 error?:keyof Copy;
 sending?:boolean;
 notice?:keyof Copy;
 codeError?:keyof Copy;
 /** Delete stays off until the empty code box is filled. */
 codeMissing?:boolean;
 passkeyFailed?:boolean;
 /** Nothing can be ordered: the backups are in use and the list leaves no other, or this account may no longer delete. */
 blocked?:boolean;
 /** The backups Cloud last refused as in use, as far as the list read again shows them. */
 held?:BackupPointView[];
}
export const canTick=(p:BackupPointView)=>!p.deleting&&p.protection!=='recovery';
export function deletionOutcome({ids,points}:BackupDeletion){
 const verified=points.filter(p=>p.verification==='verified'&&!p.deleting&&!p.practiceUntil),newest=verified[0];
 return {count:ids.length,only:ids.length===1?points.find(p=>p.id===ids[0]):undefined,
  newest:newest&&ids.includes(newest.id)?{left:verified.find(p=>!ids.includes(p.id))}:undefined};
}
