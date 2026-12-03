import {runWorkerLoop} from './worker-loop.ts';

export type MailWorkerShutdown = {stop:AbortSignal;drain:AbortSignal};

export async function runMailWorkerLoop(worker:{runOnce(shutdown:MailWorkerShutdown):Promise<boolean>},options:Pick<Parameters<typeof runWorkerLoop>[0],'signal'|'concurrency'|'onError'|'schedule'>):Promise<void>{
  const {signal:stop}=options;
  const drain=new AbortController();
  let timer:ReturnType<typeof setTimeout>|undefined;
  // Leave five seconds of the shortest deployment allowance for settlement and pool close.
  const onStop=()=>{timer=setTimeout(()=>drain.abort(),5000);};
  stop.addEventListener('abort',onStop,{once:true});
  try{
    await runWorkerLoop({...options,scheduleIntervalMs:60000,pollIntervalMs:1000,runOnce:()=>worker.runOnce({stop,drain:drain.signal})});
  }finally{
    clearTimeout(timer);
    stop.removeEventListener('abort',onStop);
  }
}
