import assert from 'node:assert/strict';
import {collectPage,type CollectPage,type ItemResult} from '../src/collect-page.ts';
import {parseJob} from '../src/job-body.ts';

const jobId='00000000-0000-4000-8000-000000000001',state='partly_done';
const family='product:1',category=null;
const job={version:1,country:'ES',languages:{default:'en',enabled:['en']},houseStyle:[],items:[
  {ref:family,kind:'product',family,category,staffName:'Tea',existing:{en:'Tea'},missing:[]},
  ...['Small','Medium','Large'].map((staffName,i)=>({
    ref:'variant:'+(i+1),kind:'variant',family,category,staffName,existing:{},missing:['en'],
  })),
]};
const {items}=parseJob(JSON.stringify(job));
const results:ItemResult[]=[
  {ref:'variant:3',names:{},placeholder:true,corrections:[]},
  {ref:'variant:1',names:{en:'Small €2'},placeholder:false,corrections:[]},
];
const failed=['variant:2'];
const page=(cursor:number,limit?:number)=>collectPage(jobId,state,items,{0:{results,failed}},cursor,limit);
const bytes=(reply:CollectPage)=>Buffer.byteLength(JSON.stringify(reply));
const full=page(0),limit=bytes(full),pair=page(0,limit-1),first=page(0,bytes(pair)-1);
const cases=[
  {limit,cursor:0,page:page(0,limit)},
  {limit:limit-1,cursor:0,page:pair},
  {limit:limit-1,cursor:2,page:page(2,limit-1)},
  {limit:bytes(pair)-1,cursor:0,page:first},
];
assert.deepEqual(cases.map(({page})=>page.nextCursor),[null,2,null,1]);
const tooSmall=bytes(first)-1;
function refusal(){
  try{page(0,tooSmall);}
  catch(error){
    if(error instanceof Error&&error.message==='translation_outcome_too_large')return error.message;
    throw error;
  }
  throw new Error('Expected the first outcome to exceed the limit');
}
const vectors={job,results,failed,cases:[...cases,{limit:tooSmall,cursor:0,error:refusal()}]};
process.stdout.write(JSON.stringify(vectors,null,2)+'\n');
