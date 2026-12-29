import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {rmSync} from 'node:fs';
import {createServer} from 'node:https';
import type {AddressInfo} from 'node:net';
import {setTimeout} from 'node:timers/promises';
import {localhostCertificate} from './localhost-certificate.ts';
interface Version {id:string;key:string;marker:boolean;size:number;state?:string;digest?:string}
/** Imitation Amazon storage in two regions, with versions kept and a copy rule. It listens on this machine only. */
export async function twoPlaces(){
 const {directory,ca,key}=localhostCertificate();rmSync(directory,{recursive:true});
 const buckets=new Map<string,Version[]>(),rules=new Map<string,string>(),log:string[]=[];
 const versions=(bucket:string)=>{if(!buckets.has(bucket))buckets.set(bucket,[]);return buckets.get(bucket)!;};
 const storage={ca,endpoint:'',log,pageSize:1000,delay:0,date:undefined as Date|undefined,
  /** Answers instead of the storage: an Amazon error, or silence. */
  refuse:undefined as ((request:string)=>{status:number;code:string}|'silent'|undefined)|undefined,
  /** Keeps a request waiting. It is carried out afterwards only if whoever sent it is still there. */
  hold:undefined as ((request:string)=>Promise<void>|undefined)|undefined,
  onHead:undefined as (()=>void)|undefined,
  put(bucket:string,name:string,size:number,state?:string,digest='ab'.repeat(32)){const id=randomUUID();versions(bucket).unshift({id,key:name,marker:false,size,state,digest});return id;},
  mark(bucket:string,name:string){versions(bucket).unshift({id:randomUUID(),key:name,marker:true,size:0});},
  setState(bucket:string,name:string,state?:string){for(const v of versions(bucket))if(v.key===name)v.state=state;},
  count:(bucket:string,name:string)=>versions(bucket).filter(v=>v.key===name).length,
  clear(bucket:string,name:string){buckets.set(bucket,versions(bucket).filter(v=>v.key!==name));},
  rule(bucket:string,destination?:string,{prefix='snapshots/',enabled=true,schedule=''}={}){
   const filter=schedule?`<And><Prefix>${prefix}</Prefix><Tag><Key>schedule</Key><Value>${schedule}</Value></Tag></And>`:`<Prefix>${prefix}</Prefix>`;
   if(destination)rules.set(bucket,`<Rule><ID>cold</ID><Priority>1</Priority><Status>${enabled?'Enabled':'Disabled'}</Status><Filter>${filter}</Filter><Destination><Bucket>arn:aws:s3:::${destination}</Bucket></Destination></Rule>`);
   else rules.delete(bucket);
  },
  async close(){server.closeAllConnections();server.close();await once(server,'close');},
 };
 const server=createServer({key,cert:ca},async(req,res)=>{
  const url=new URL(req.url!,'https://localhost'),[,bucket='',...rest]=url.pathname.split('/'),name=rest.join('/'),request=`${req.method} ${req.url}`;log.push(request);
  if(storage.delay)await setTimeout(storage.delay);
  if(storage.date)res.setHeader('date',storage.date.toUTCString());
  const refused=storage.refuse?.(request);
  if(refused==='silent')return;
  if(refused){res.writeHead(refused.status).end(`<Error><Code>${refused.code}</Code></Error>`);return;}
  if(storage.hold){await storage.hold(request);if(req.socket.destroyed)return;}
  const all=versions(bucket);
  if(req.method==='PUT'&&req.headers['x-amz-copy-source']){
   const [from='',...file]=String(req.headers['x-amz-copy-source']).split('/'),source=versions(from).find(v=>v.key===name);
   if(file.join('/')!==name||!rules.get(from)?.includes(`:::${bucket}<`)||
      req.headers['if-none-match']!=='*'||req.headers['x-amz-storage-class']!=='GLACIER_IR'||
      req.headers['x-amz-checksum-algorithm']!=='SHA256'){res.writeHead(400).end();return;}
   if(!source||source.marker){res.writeHead(404).end('<Error><Code>NoSuchKey</Code></Error>');return;}
   // As at Amazon, a file deleted without its version does not count as there.
   if(all.find(v=>v.key===name)?.marker===false){res.writeHead(412).end();return;}
   storage.put(bucket,name,source.size,undefined,source.digest);
   res.end('<CopyObjectResult><ETag>copy</ETag></CopyObjectResult>');return;
  }
  if(req.method==='HEAD'){
   storage.onHead?.();storage.onHead=undefined;
   const v=all.find(x=>x.key===name&&(!url.searchParams.has('versionId')||x.id===url.searchParams.get('versionId')));
   if(req.headers['x-amz-checksum-mode']==='ENABLED'&&v?.digest)res.setHeader('x-amz-checksum-sha256',Buffer.from(v.digest,'hex').toString('base64'));
   if(!v||v.marker){res.writeHead(404).end();return;}
   res.writeHead(200,{'content-length':v.size,...(v.state?{'x-amz-replication-status':v.state}:{})}).end();return;
  }
  if(req.method==='DELETE'){
   const id=url.searchParams.get('versionId');
   if(id)buckets.set(bucket,all.filter(x=>x.id!==id));else storage.mark(bucket,name);
   res.writeHead(204).end();return;
  }
  if(url.searchParams.has('replication')){
   const rule=rules.get(bucket);
   if(rule)res.end(`<ReplicationConfiguration><Role>r</Role>${rule}</ReplicationConfiguration>`);
   else res.writeHead(404).end('<Error><Code>ReplicationConfigurationNotFoundError</Code></Error>');
   return;
  }
  if(req.method==='GET'&&name){
   const file=all.find(v=>v.key===name);
   if(!file||file.marker){res.writeHead(404).end();return;}
   res.end(Buffer.alloc(file.size));return;
  }
  const found=all.filter(x=>x.key.startsWith(url.searchParams.get('prefix')??'')),marker=url.searchParams.get('version-id-marker');
  const start=marker?found.findIndex(x=>x.id===marker)+1:0,page=found.slice(start,start+storage.pageSize),more=start+page.length<found.length;
  res.end('<ListVersionsResult>'+`<IsTruncated>${more}</IsTruncated>`+(more?`<NextKeyMarker>${page.at(-1)!.key}</NextKeyMarker><NextVersionIdMarker>${page.at(-1)!.id}</NextVersionIdMarker>`:'')+page.map(v=>{
   const latest=all.find(x=>x.key===v.key)===v,tag=v.marker?'DeleteMarker':'Version';
   return `<${tag}><Key>${v.key}</Key><VersionId>${v.id}</VersionId><IsLatest>${latest}</IsLatest>${v.marker?'':`<Size>${v.size}</Size>`}</${tag}>`;
  }).join('')+'</ListVersionsResult>');
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');storage.endpoint='https://localhost:'+(server.address() as AddressInfo).port;
 return storage;
}
