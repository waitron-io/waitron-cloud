import {registerHooks} from 'node:module';

const cli=new URL('../../src/ses-feedback-cli.ts',import.meta.url).href;
const policy=JSON.parse(process.env.LOCAL_FEEDBACK_POLICY);
const service=new URL('../../src/ses-feedback-service.ts',import.meta.url).href;
const worker=new URL('../../src/ses-feedback-worker.ts',import.meta.url).href;
// Only this child command receives synthetic qualification and an in-memory wire.
registerHooks({resolve(specifier,context,next){
 if(context.parentURL===cli&&specifier==='./ses-feedback-pinned-policy.ts')return {
  url:'data:text/javascript,'+encodeURIComponent(`export const spainAccountMailPolicy=()=>(${JSON.stringify(policy)});`),shortCircuit:true};
 if(context.parentURL===cli&&specifier==='./ses-feedback-test-venue-policy.ts'&&process.env.LOCAL_FEEDBACK_MODE==='idle-test-venue')return {
  url:'data:text/javascript,'+encodeURIComponent(`export const testVenueSesFeedbackPolicy=${JSON.stringify(policy)};`),shortCircuit:true};
 if(context.parentURL===service&&specifier==='./ses-feedback-worker.ts'&&process.env.LOCAL_FEEDBACK_MODE==='idle-test-venue')return {
  url:'data:text/javascript,'+encodeURIComponent(`import {SesFeedbackWorker as Worker} from ${JSON.stringify(worker)};
    export class SesFeedbackWorker extends Worker {
      constructor(options){super(options);process.send?.({stage:'worker',paidPause:options.paidPause});}
    }`),shortCircuit:true};
 if(context.parentURL===cli&&specifier==='./ses-feedback-queue.ts')return {
  url:new URL('./ses-feedback-cli-wire.mjs',import.meta.url).href,shortCircuit:true};
 return next(specifier,context);
}});
process.once('beforeExit',code=>console.log(JSON.stringify({drained:true,code})));
