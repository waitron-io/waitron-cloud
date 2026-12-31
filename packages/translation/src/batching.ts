import {hasTargets,requested,type JobItem} from './job-body.ts';
export const batchTarget=90;
export function planBatches(items:readonly JobItem[],main?:string):JobItem[][]{
 const names=items.filter(i=>!i.descriptionOf);
 const active=new Set(names.filter(hasTargets).map(i=>i.family));
 const batches=nameBatches(names.filter(i=>active.has(i.family)));
 const byRef=new Map(names.map(i=>[i.ref,i]));
 let current=new Map<string,JobItem>(),size=0;
 for(const row of items){
  if(!row.descriptionOf)continue;
  const source=(main&&row.existing[main])||Object.values(row.existing)[0]!;
  const cost=source.length*requested(row).length;
  const context=new Set([row.family,row.descriptionOf].filter(ref=>byRef.has(ref)));
  const added=[...context].filter(ref=>!current.has(ref)).length;
  if(current.size&&(current.size+added+1>batchTarget||size+cost>12000)){
   batches.push([...current.values()]);
   current=new Map();size=0;
  }
  for(const ref of context)current.set(ref,{...byRef.get(ref)!,missing:[],again:[]});
  current.set(row.ref,row);
  size+=cost;
 }
 if(current.size)batches.push([...current.values()]);
 return batches;
}
function nameBatches(items:readonly JobItem[]):JobItem[][]{
 const families=new Map<string,JobItem[]>();
 for(const item of items){const f=families.get(item.family);if(f)f.push(item);else families.set(item.family,[item]);}
 const groups=new Map<string|null,JobItem[][]>();
 for(const members of families.values()){
  const head=members.find(m=>m.ref===m.family)??members[0]!;
  const g=groups.get(head.category);if(g)g.push(members);else groups.set(head.category,[members]);
 }
 const batches:JobItem[][]=[];let current:JobItem[]=[];
 const close=()=>{if(current.length){batches.push(current);current=[];}};
 for(const group of groups.values()){
  const size=group.reduce((n,f)=>n+f.length,0);
  if(size<=batchTarget){if(current.length+size>batchTarget)close();for(const f of group)current.push(...f);continue;}
  for(const family of group){
   if(family.length>batchTarget){close();batches.push([...family]);continue;}
   if(current.length+family.length>batchTarget)close();
   current.push(...family);
  }
 }
 close();return batches;
}
