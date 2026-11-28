import type { Pool, PoolClient } from 'pg';

export type TransactionOptions = {discardOnReadOnly?: boolean; drain?: AbortSignal};
export class TransactionDrainExpired extends Error {}

export async function transaction<T>(pool: Pool, action: (client: PoolClient) => Promise<T>, options?: TransactionOptions): Promise<T> {
  const drain=options?.drain;
  if(drain?.aborted)throw new TransactionDrainExpired();
  let abandon:(()=>void)|undefined;
  let failure:{error:unknown}|undefined;
  const run=async()=>{
    const client = await pool.connect();
    if(drain?.aborted){client.release();throw new TransactionDrainExpired();}
    let discard = false, abandoned = false;
    // A borrowed pg client emits failures itself, including between awaited queries.
    const onError = () => { discard = true; };
    client.on('error', onError);
    abandon=()=>{
      // PostgreSQL can complete a COMMIT it already received.
      abandoned=true;
      client.release(true);
    };
    try {
      await client.query('BEGIN');
      const result = await action(client);
      if(abandoned)throw new TransactionDrainExpired();
      await client.query('COMMIT');
      return result;
    } catch (error) {
      failure={error};
      if(options?.discardOnReadOnly&&error instanceof Error&&'code' in error&&error.code==='25006')discard=true;
      // Rollback needs a live connection.
      if(!abandoned){
        try { await client.query('ROLLBACK'); }
        catch { discard = true; }
      }
      throw error;
    } finally {
      abandon=undefined;
      if(!abandoned)client.release(discard);
      client.removeListener('error', onError);
    }
  };
  if(!drain)return run();
  let expire!:(error:unknown)=>void;
  const expired=new Promise<never>((_,reject)=>{expire=reject;});
  const onDrain=()=>{
    // An error obtained before the deadline still counts even if rollback stalls.
    expire(failure?failure.error:new TransactionDrainExpired());
    abandon?.();
  };
  drain.addEventListener('abort',onDrain,{once:true});
  try{return await Promise.race([run(),expired]);}
  finally{drain.removeEventListener('abort',onDrain);}
}
