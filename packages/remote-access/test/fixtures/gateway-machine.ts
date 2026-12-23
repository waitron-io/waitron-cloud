import {Server} from 'node:net';
// Loaded before the gateway program: its own port may be taken on this machine, and its sharing check must not leave it.
const listen=Server.prototype.listen as (...args:unknown[])=>Server;
Server.prototype.listen=function(this:Server,port:unknown,...rest:unknown[]){
 return listen.call(this,port===8080?Number(process.env.TEST_GATE_PORT):port,...rest);
} as typeof Server.prototype.listen;
globalThis.fetch=async()=>{throw new Error('no sharing check here');};
