import {isIP} from 'node:net';

export function canonicalOrigin(value:unknown):value is string{
 if(typeof value!=='string'||value.length>253)return false;
 try{const u=new URL(value);return u.protocol==='https:'&&u.origin===value&&!u.username&&!u.password;}catch{return false;}
}
export function privateManagementOrigin(value:unknown):value is string {
  if(typeof value!=='string'||value.length>253)return false;
  try {
    const u=new URL(value);
    if(u.protocol!=='https:'||u.origin!==value||u.username||u.password)return false;
    if(u.hostname.endsWith('.local'))return /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+local$/.test(u.hostname);
    if(isIP(u.hostname)!==4)return false;
    const [a,b]=u.hostname.split('.').map(Number);
    return a===10||(a===172&&b!==undefined&&b>=16&&b<=31)||(a===192&&b===168);
  } catch {return false;}
}
