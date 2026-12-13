export async function boundedBody(response:Response,limit:number){
 const length=response.headers.get('content-length');
 if(length!==null&&Number(length)>limit)throw new Error('body_too_large');
 if(!response.body)return '';
 const reader=response.body.getReader(),parts:Uint8Array[]=[];
 let size=0;
 try{
  for(;;){
   const {done,value}=await reader.read();
   if(done)break;
   size+=value.byteLength;
   if(size>limit)throw new Error('body_too_large');
   parts.push(value);
  }
 }finally{reader.releaseLock();}
 return Buffer.concat(parts).toString('utf8');
}
