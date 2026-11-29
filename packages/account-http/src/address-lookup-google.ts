import {validateHeaderValue} from 'node:http';

type SuggestInput={query:string;language:'es'|'en'};
type ValidationInput={selectedText:string}|{selectedPlaceId:string};
type RequestOptions=Pick<RequestInit,'method'|'headers'|'body'>;
type GoogleRequest=(endpoint:string,options:RequestOptions)=>Promise<unknown>;
type ErrorCode='invalid_input'|'timeout'|'cancelled'|'rate_limited'|'refused'|'unavailable'|'malformed';
export class AddressLookupError extends Error{
 readonly code:ErrorCode;readonly dispatched:boolean;
 constructor(code:ErrorCode,dispatched:boolean){super(code);this.code=code;this.dispatched=dispatched;}
}
function fail(code:ErrorCode,dispatched=false):never{throw new AddressLookupError(code,dispatched);}
function record(value:unknown):Record<string,unknown>{
 if(!value||typeof value!=='object'||Array.isArray(value))fail('malformed',true);
 return value as Record<string,unknown>;
}
// Only fixed codes are safe to log. Provider messages and metadata may echo the request.
const googleErrorStatuses=new Set<unknown>([
 'CANCELLED','UNKNOWN','INVALID_ARGUMENT','DEADLINE_EXCEEDED','NOT_FOUND','ALREADY_EXISTS',
 'PERMISSION_DENIED','UNAUTHENTICATED','RESOURCE_EXHAUSTED','FAILED_PRECONDITION','ABORTED',
 'OUT_OF_RANGE','UNIMPLEMENTED','INTERNAL','UNAVAILABLE','DATA_LOSS',
]);
const googleErrorReasons=new Set<unknown>([
 'API_KEY_INVALID','API_KEY_SERVICE_BLOCKED','API_KEY_IP_ADDRESS_BLOCKED','API_KEY_HTTP_REFERRER_BLOCKED',
 'SERVICE_DISABLED','BILLING_DISABLED','RATE_LIMIT_EXCEEDED','RESOURCE_QUOTA_EXCEEDED',
]);
function refusalCodes(reply:unknown){
 const error=record(record(reply).error);
 const detail=Array.isArray(error.details)?error.details.find(detail=>
  detail?.['@type']==='type.googleapis.com/google.rpc.ErrorInfo'&&detail.domain==='googleapis.com'&&googleErrorReasons.has(detail.reason),
 ):undefined;
 return {...(googleErrorStatuses.has(error.status)&&{status:error.status}),...(detail&&{reason:detail.reason})};
}
function text(value:unknown):string{
 if(value===undefined)return '';
 if(typeof value!=='string')fail('malformed',true);
 return value;
}
export function checkInput(value:unknown,validation=false){
 if(typeof value!=='string'||!value.trim()||Buffer.byteLength(value,'utf8')>512
  ||(validation&&Array.from(value).length+2>280))fail('invalid_input');
}
export function isPlaceId(value:unknown):value is string{
 return typeof value==='string'&&value.length>=1&&value.length<=2048&&!/[^A-Za-z0-9_-]/.test(value);
}

const placeAddressTypes=new Set([
 'route','street_number','subpremise','postal_code','locality','administrative_area_level_2','country',
]);
function placeAddress(value:unknown){
 const place=record(value),postal=place.postalAddress===undefined?{}:record(place.postalAddress);
 const components=new Map<string,string>();
 if(place.addressComponents!==undefined){
  if(!Array.isArray(place.addressComponents))fail('malformed',true);
  for(const item of place.addressComponents){
   const component=record(item);
   if(!Array.isArray(component.types)||component.types.some(type=>typeof type!=='string'))fail('malformed',true);
   for(const type of component.types){
    if(!placeAddressTypes.has(type))continue;
    const name=text(type==='country'?component.shortText:component.longText).trim();
    if(components.has(type)&&components.get(type)!==name)fail('malformed',true);
    components.set(type,name);
   }
  }
 }
 const country=components.get('country'),region=postal.regionCode;
 if((country!==undefined&&country!=='ES')||(region!==undefined&&region!=='ES')||(country!=='ES'&&region!=='ES'))fail('malformed',true);
 const postalCode=components.get('postal_code')||text(postal.postalCode);
 const locality=components.get('locality')||text(postal.locality);
 const administrativeArea=components.get('administrative_area_level_2')||text(postal.administrativeArea);
 const route=components.get('route');
 // Build the street line from address components so it cannot inherit the place's display name.
 const street=route?[route,components.get('street_number')].filter(Boolean).join(' '):'';
 const unit=components.get('subpremise');
 // Address Validation requires one address line even for a place that only identifies a locality.
 const address=street
  ?{regionCode:'ES',addressLines:unit?[street,unit]:[street],postalCode,locality,administrativeArea}
  :{regionCode:'ES',addressLines:[[...new Set([postalCode,locality,administrativeArea].filter(Boolean))].join(' ')]};
 if(!address.addressLines[0]||Array.from(Object.values(address).flat().join('')).length>280)fail('malformed',true);
 return {address,hasStreet:!!street};
}

function draft(value:unknown,hasStreet=true){
 const address=record(record(record(value).result).address),postal=record(address.postalAddress);
 if(postal.regionCode!=='ES')fail('malformed',true);
 const components=new Map<string,string>();
 if(address.addressComponents!==undefined){
  if(!Array.isArray(address.addressComponents))fail('malformed',true);
  for(const item of address.addressComponents){
   const component=record(item),kind=text(component.componentType),name=text(record(component.componentName).text);
   if(components.has(kind)&&components.get(kind)!==name)fail('malformed',true);
   components.set(kind,name);
  }
 }
 const country=components.get('country');
 if(country!==undefined&&!['es','españa','espanya','espainia','spain'].includes(country.normalize('NFC').toLowerCase()))fail('malformed',true);
 const route=components.get('route'),number=components.get('street_number');
 const firstPostalLine=Array.isArray(postal.addressLines)?postal.addressLines[0]:undefined;
 const postalLine=typeof firstPostalLine==='string'?firstPostalLine:'';
 // Only recover a missing house number when the postal line names the same street.
 const postalNumber=route&&!number&&postalLine.startsWith(route)
  ? /^[\s,]+(\d+[a-z]?)$/iu.exec(postalLine.slice(route.length))?.[1] : undefined;
 const street=[route,number||postalNumber].filter(Boolean).join(' ');
 const addressLine1=route?street:postalLine||street;
 return {provider:'google' as const,fields:{
  addressLine1:hasStreet?addressLine1:'',
  addressLine2:components.get('subpremise')||null,postalCode:text(postal.postalCode),city:text(postal.locality),
  province:components.get('administrative_area_level_2')||text(postal.administrativeArea),countryCode:'ES' as const,
 }};
}

export function createGoogleAddressClient(options:{apiKey:string;fetcher:typeof fetch}){
 if(!options||typeof options.apiKey!=='string'||!options.apiKey.trim()||typeof options.fetcher!=='function')fail('invalid_input');
 try{validateHeaderValue('X-Goog-Api-Key',options.apiKey);}catch{fail('invalid_input');}
 async function request(endpoint:string,optionsForRequest:RequestOptions,signal:AbortSignal,caller?:AbortSignal):Promise<unknown>{
  if(signal.aborted)fail(caller?.aborted?'cancelled':'timeout');
  let reader:ReadableStreamDefaultReader<Uint8Array>|undefined;
  const cancel=()=>{void reader?.cancel().catch(()=>{});};
  signal.addEventListener('abort',cancel,{once:true});
  async function readReply(response:Response):Promise<unknown>{
   reader=response.body?.getReader();if(!reader)fail('malformed',true);
   const chunks:Uint8Array[]=[];let size=0;
   for(;;){
    const {done,value}=await reader.read();signal.throwIfAborted();if(done)break;
    size+=value.byteLength;if(size>65536)fail('malformed',true);chunks.push(value);
   }
   try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));}
   catch{fail('malformed',true);}
  }
  try{
   let response:Response;
   try{
    response=await options.fetcher(endpoint,{...optionsForRequest,redirect:'error',signal,
     headers:{...optionsForRequest.headers,'X-Goog-Api-Key':options.apiKey}});
    signal.throwIfAborted();
    if(response.ok)return await readReply(response);
   }catch(error){
    // Once fetch starts, a failed or cancelled reply cannot prove the request was not billed.
    if(signal.aborted)fail(caller?.aborted?'cancelled':'timeout',true);
    if(error instanceof AddressLookupError)throw error;
    fail('unavailable',true);
   }
   // A refusal is still known when only its diagnostic body times out.
   const codes=await readReply(response).then(refusalCodes).catch(()=>undefined);
   console.warn('Google address lookup refused',{httpStatus:response.status,...codes});
   fail(response.status===429?'rate_limited':response.status>=500?'unavailable':'refused',true);
  }finally{
   signal.removeEventListener('abort',cancel);cancel();
  }
 }
 async function withinDeadline<T>(caller:AbortSignal|undefined,run:(send:GoogleRequest)=>Promise<T>):Promise<T>{
  const deadline=new AbortController(),signal=caller?AbortSignal.any([caller,deadline.signal]):deadline.signal;
  const timer=setTimeout(()=>deadline.abort(),5000);timer.unref();
  try{return await run((endpoint,init)=>request(endpoint,init,signal,caller));}
  finally{clearTimeout(timer);deadline.abort();}
 }
 function post(body:unknown):RequestOptions{
  return {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)};
 }
 return {
  async suggest(input:SuggestInput,signal?:AbortSignal){
   checkInput(input?.query);
   if(!['es','en'].includes(input.language))fail('invalid_input');
   const reply=record(await withinDeadline(signal,send=>send('https://places.googleapis.com/v1/places:autocomplete',post({
    input:input.query,includedRegionCodes:['es'],languageCode:input.language,
   }))));
   if(reply.suggestions===undefined&&Object.keys(reply).length===0)return {provider:'google' as const,candidates:[]};
   if(!Array.isArray(reply.suggestions))fail('malformed',true);
   const candidates=reply.suggestions.slice(0,5).map(item=>{
    const prediction=record(record(item).placePrediction),name=record(prediction.text).text;
    if(typeof name!=='string'||!name.trim()||Buffer.byteLength(name,'utf8')>512)fail('malformed',true);
    return isPlaceId(prediction.placeId)?{text:name,placeId:prediction.placeId}:{text:name};
   });
   return {provider:'google' as const,candidates};
  },
  async validate(input:ValidationInput,signal?:AbortSignal){
   const endpoint='https://addressvalidation.googleapis.com/v1:validateAddress';
   if(input&&'selectedPlaceId' in input){
    if(!isPlaceId(input.selectedPlaceId))fail('invalid_input');
    return withinDeadline(signal,async send=>{
     const reply=await send(`https://places.googleapis.com/v1/places/${encodeURIComponent(input.selectedPlaceId)}?languageCode=es`,{
      method:'GET',headers:{'X-Goog-FieldMask':'addressComponents,postalAddress'},
     });
     const {address,hasStreet}=placeAddress(reply);
     const validated=await send(endpoint,post({address})).catch(error=>{
      if(error instanceof AddressLookupError&&!error.dispatched)fail(error.code,true);
      throw error;
     });
     return draft(validated,hasStreet);
    });
   }
   checkInput(input?.selectedText,true);
   return draft(await withinDeadline(signal,send=>send(endpoint,post({address:{regionCode:'ES',addressLines:[input.selectedText]}}))));
  },
 };
}
