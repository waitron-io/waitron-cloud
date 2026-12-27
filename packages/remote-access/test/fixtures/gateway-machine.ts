import {Server} from 'node:net';
// Loaded before the gateway program: its own port may be taken on this machine, and its sharing check must not leave it.
const listen=Server.prototype.listen as (...args:unknown[])=>Server;
Server.prototype.listen=function(this:Server,port:unknown,...rest:unknown[]){
 return listen.call(this,port===8080?Number(process.env.TEST_GATE_PORT):port===8081?Number(process.env.TEST_BUSY_PORT):port,...rest);
} as typeof Server.prototype.listen;
globalThis.fetch=async(url,options)=>{
 if(options?.method==='POST'&&String(url).startsWith('http://10.79.0.3:3445/busy/')){
  console.log(String(url));return new Response(null,{status:204});
 }
 throw new Error('no sharing check here');
};
