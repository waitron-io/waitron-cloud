import assert from 'node:assert/strict';
import type {Pool,PoolClient} from 'pg';

interface PlanNode {
 'Node Type':string;
 'Relation Name'?:string;
 Alias?:string;
 'Index Name'?:string;
 'Index Cond'?:string;
 'Actual Rows':number;
 'Actual Loops':number;
 'Rows Removed by Filter'?:number;
 'Rows Removed by Index Recheck'?:number;
 Plans?:PlanNode[];
}

export const scaleRows=Number(process.env.TEST_TRANSLATION_SCALE_ROWS??50_000);

export async function captureQuery(pool:Pool,operation:()=>Promise<unknown>){
 let query:{sql:string;values:unknown[]}|undefined;
 let restore:(()=>void)|undefined;
 const capture=(client:PoolClient)=>{
  const original=client.query;
  restore=()=>{client.query=original;};
  client.query=function(this:PoolClient,...args:unknown[]){
   if(typeof args[0]==='string'&&args[0].startsWith('SELECT')){
    client.query=original;
    query={sql:args[0],values:args[1] as unknown[]};
   }
   return Reflect.apply(original,this,args);
  } as PoolClient['query'];
 };
 pool.once('acquire',capture);
 try{await operation();}finally{restore?.();pool.off('acquire',capture);}
 assert.ok(query,'captured product SELECT');
 return query;
}

function scans(node:PlanNode):PlanNode[]{
 return [...(node['Relation Name']?[node]:[]),...(node.Plans??[]).flatMap(scans)];
}

export async function explainScans(pool:Pool,{sql,values}:{sql:string;values:unknown[]}){
 const client=await pool.connect();
 try{
  await client.query('BEGIN');
  const {rows}=await client.query<{'QUERY PLAN':{Plan:PlanNode}[]}>('EXPLAIN (ANALYZE, FORMAT JSON) '+sql,values);
  return scans(rows[0]!['QUERY PLAN'][0]!.Plan).map(node=>{
   const index=node.Plans?.find(child=>child['Node Type']==='Bitmap Index Scan')??node;
   const loops=node['Actual Loops'];
   const returned=node['Actual Rows']*loops,filtered=(node['Rows Removed by Filter']??0)*loops;
   const rechecked=(node['Rows Removed by Index Recheck']??0)*loops;
   return {relation:node['Relation Name'],alias:node.Alias,type:node['Node Type'],index:index['Index Name'],condition:index['Index Cond'],
    returned,filtered,rechecked,loops,visited:returned+filtered+rechecked};
  });
 }finally{try{await client.query('ROLLBACK');}finally{client.release();}}
}
