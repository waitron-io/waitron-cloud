import {runWorkerLoop} from './worker-loop.ts';

export type MailWorkerShutdown = {stop:AbortSignal;drain:AbortSignal;settlement?:AbortSignal};

export async function runMailWorkerLoop(worker:{runOnce(shutdown:MailWorkerShutdown):Promise<boolean>},options:Pick<Parameters<typeof runWorkerLoop>[0],'signal'|'concurrency'|'onError'|'schedule'>):Promise<void>{
  const {signal:stop}=options;
  const drain=new AbortController();
  const settlement=new AbortController();
  let drainTimer:ReturnType<typeof setTimeout>|undefined,settlementTimer:ReturnType<typeof setTimeout>|undefined;
  // Give an in-flight SMTP reply five seconds, then leave time for settlement and pool close.
  const onStop=()=>{
    drainTimer=setTimeout(()=>drain.abort(),5000);
    settlementTimer=setTimeout(()=>settlement.abort(),8000);
  };
  stop.addEventListener('abort',onStop,{once:true});
  try{
    await runWorkerLoop({...options,scheduleIntervalMs:60000,pollIntervalMs:1000,runOnce:()=>worker.runOnce({stop,drain:drain.signal,settlement:settlement.signal})});
  }finally{
    clearTimeout(drainTimer);clearTimeout(settlementTimer);
    stop.removeEventListener('abort',onStop);
  }
}
