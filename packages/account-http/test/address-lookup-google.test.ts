import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createServer} from 'node:http';
import {createGoogleAddressClient} from '../src/address-lookup-google.ts';

test('Google suggestions carry text and a usable ID while the request carries Spain and language',async()=>{
 const calls:{url:string;options:RequestInit}[]=[];
 const client=createGoogleAddressClient({apiKey:'synthetic-key',fetcher:async(url,options)=>{
  calls.push({url:String(url),options:options!});
  return Response.json({suggestions:[
   {placePrediction:{place:'places/private-id',placeId:'private-id',text:{text:'Calle de Prueba 12, Madrid',matches:[]},types:['street_address'],distanceMeters:7}},
   {placePrediction:{placeId:'../unsafe',text:{text:'Calle de Prueba 14, Madrid'}}},
  ]});
 }});
 assert.deepEqual(await client.suggest({query:'Calle de Prueba 12',language:'es'}),{
  provider:'google',candidates:[{text:'Calle de Prueba 12, Madrid',placeId:'private-id'},{text:'Calle de Prueba 14, Madrid'}],
 });
 assert.equal(calls.length,1);
 assert.equal(calls[0]!.url,'https://places.googleapis.com/v1/places:autocomplete');
 assert.equal(calls[0]!.options.redirect,'error');
 assert.equal(new Headers(calls[0]!.options.headers).get('X-Goog-Api-Key'),'synthetic-key');
 assert.deepEqual(JSON.parse(String(calls[0]!.options.body)),{input:'Calle de Prueba 12',includedRegionCodes:['es'],languageCode:'es'});
});

test('neither Google request sends a session token',async()=>{
 const requests:Record<string,unknown>[]=[];
 const client=createGoogleAddressClient({apiKey:'k',fetcher:async(_url,options)=>{
  requests.push(JSON.parse(String(options!.body)));
  return Response.json(requests.length===1?{}:{result:{address:{postalAddress:{regionCode:'ES'}}}});
 }});
 await client.suggest({query:'Calle de Prueba 12',language:'es'});
 await client.validate({selectedText:'Calle de Prueba 12, Madrid'});
 assert.deepEqual(requests.map(body=>Object.hasOwn(body,'sessionToken')),[false,false]);
});

const address={postalAddress:{regionCode:'ES',postalCode:'28013',locality:'Madrid'},addressComponents:[
 {componentType:'route',componentName:{text:'Calle de Prueba',languageCode:'es'},confirmationLevel:'CONFIRMED'},
 {componentType:'street_number',componentName:{text:'12'},confirmationLevel:'CONFIRMED'},
 {componentType:'subpremise',componentName:{text:'2º B'},confirmationLevel:'UNCONFIRMED_BUT_PLAUSIBLE'},
 {componentType:'administrative_area_level_2',componentName:{text:'Madrid'},confirmationLevel:'CONFIRMED'},
 {componentType:'country',componentName:{text:'España',languageCode:'es'},confirmationLevel:'CONFIRMED'},
]};
const validationReply={result:{address,verdict:{addressComplete:true},geocode:{placeId:'private-id',location:{latitude:40,longitude:-3}},metadata:{business:true}},responseId:'private-response-id'};
const details={addressComponents:[
 {types:['route'],longText:'Calle de Prueba',shortText:'C. de Prueba'},
 {types:['street_number'],longText:'12',shortText:'12'},
 {types:['subpremise'],longText:'2º B'},
 {types:['locality','political'],longText:'Madrid'},
 {types:['administrative_area_level_2','political'],longText:'Madrid'},
 {types:['country','political'],longText:'España',shortText:'ES'},
 {types:['postal_code'],longText:'28013'},
],postalAddress:{regionCode:'ES',addressLines:['PRIVATE-QUERY']}};

test('a selected place sends only its structured Spanish address to validation',async()=>{
 const calls:{url:string;options:RequestInit}[]=[];
 const client=createGoogleAddressClient({apiKey:'synthetic-key',fetcher:async(url,options)=>{
  calls.push({url:String(url),options:options!});
  return Response.json(calls.length===1?details:validationReply);
 }});
 assert.deepEqual(await client.validate({selectedPlaceId:'ChIJ_example-12'}),{
  provider:'google',fields:{addressLine1:'Calle de Prueba 12',addressLine2:'2º B',postalCode:'28013',city:'Madrid',province:'Madrid',countryCode:'ES'},
 });
 assert.deepEqual(calls.map(call=>[call.options.method,call.url]),[
  ['GET','https://places.googleapis.com/v1/places/ChIJ_example-12?languageCode=es'],
  ['POST','https://addressvalidation.googleapis.com/v1:validateAddress'],
 ]);
 assert.equal(calls[0]!.options.body,undefined);
 assert.equal(calls[0]!.options.redirect,'error');
 const headers=new Headers(calls[0]!.options.headers);
 assert.equal(headers.get('X-Goog-Api-Key'),'synthetic-key');
 assert.equal(headers.get('X-Goog-FieldMask'),'addressComponents,postalAddress');
 assert.deepEqual(JSON.parse(String(calls[1]!.options.body)),{address:{
  regionCode:'ES',addressLines:['Calle de Prueba 12','2º B'],postalCode:'28013',locality:'Madrid',administrativeArea:'Madrid',
 }});
});

test('only the validation reply supplies the partial draft for a selected place',async()=>{
 let posted:unknown;
 const client=createGoogleAddressClient({apiKey:'k',fetcher:async(_url,options)=>{
  if(options?.method==='GET')return Response.json({addressComponents:[{types:['route'],longText:'Calle de Prueba'}],
   postalAddress:{regionCode:'ES',locality:'Pruebatown',postalCode:'28013',administrativeArea:'Madrid'}});
  posted=JSON.parse(String(options?.body));
  return Response.json({result:{address:{postalAddress:{regionCode:'ES',addressLines:['Calle de Prueba']}}}});
 }});
 assert.deepEqual(await client.validate({selectedPlaceId:'test-id'}),{provider:'google',fields:{
  addressLine1:'Calle de Prueba',addressLine2:null,postalCode:'',city:'',province:'',countryCode:'ES',
 }});
 assert.deepEqual(posted,{address:{regionCode:'ES',addressLines:['Calle de Prueba'],postalCode:'28013',locality:'Pruebatown',administrativeArea:'Madrid'}});
});

test('a town-only place leaves the draft street blank',async()=>{
 let sentAddress:unknown;
 const client=createGoogleAddressClient({apiKey:'k',fetcher:async(_url,options)=>{
  if(options?.method==='GET')return Response.json({postalAddress:{
   regionCode:'ES',locality:'Villa de Prueba',administrativeArea:'Villa de Prueba',addressLines:['PRIVATE-QUERY'],
  }});
  sentAddress=JSON.parse(String(options?.body));
  return Response.json({result:{address:{postalAddress:{
   regionCode:'ES',locality:'Villa de Prueba',administrativeArea:'Villa de Prueba',addressLines:['Villa de Prueba'],
  }}}});
 }});
 assert.deepEqual((await client.validate({selectedPlaceId:'test-town'})).fields,{
  addressLine1:'',addressLine2:null,postalCode:'',city:'Villa de Prueba',province:'Villa de Prueba',countryCode:'ES',
 });
 assert.deepEqual(sentAddress,{address:{regionCode:'ES',addressLines:['Villa de Prueba']}});
});

test('Details and Address Validation share one five-second deadline',async(t)=>{
 t.mock.timers.enable({apis:['setTimeout']});
 let validationStarted=false,settled=false;
 const client=createGoogleAddressClient({apiKey:'k',fetcher:async(_url,options)=>{
  if(options?.method==='GET'){
   await new Promise<void>(resolve=>setTimeout(resolve,4000));
   return Response.json(details);
  }
  validationStarted=true;
  return new Promise<Response>((_resolve,reject)=>options!.signal!.addEventListener('abort',()=>reject(new Error('PRIVATE-REPLY')),{once:true}));
 }});
 const pending=refuses(()=>client.validate({selectedPlaceId:'test-id'}),'timeout',true).then(()=>{settled=true;});
 t.mock.timers.tick(4000);
 await new Promise<void>(resolve=>setImmediate(resolve));
 assert.equal(validationStarted,true);
 t.mock.timers.tick(999);
 await new Promise<void>(resolve=>setImmediate(resolve));
 assert.equal(settled,false);
 t.mock.timers.tick(1);
 await new Promise<void>(resolve=>setImmediate(resolve));
 assert.equal(settled,true);
 await pending;
});

test('unsafe place IDs never dispatch and unusable Details never reach validation',async()=>{
 const forbidden=[
  {...details,postalAddress:{regionCode:'PT'}},
  {...details,addressComponents:[...details.addressComponents,{types:['route'],longText:'Otra calle'}]},
  {addressComponents:details.addressComponents.filter(item=>!item.types.includes('country'))},
  {postalAddress:{regionCode:'ES'}},
 ];
 for(const reply of forbidden){
  const methods:string[]=[];
  const client=createGoogleAddressClient({apiKey:'k',fetcher:async(_url,options)=>{
   methods.push(options!.method!);return Response.json(reply);
  }});
  for(const selectedPlaceId of ['../unsafe','id\n',''.padEnd(2049,'x')]){
   await refuses(()=>client.validate({selectedPlaceId}),'invalid_input',false);
  }
  assert.deepEqual(methods,[]);
  await refuses(()=>client.validate({selectedPlaceId:'test-id'}),'malformed',true);
  assert.deepEqual(methods,['GET']);
 }
});

test('validation maps only editable address fields and never claims country-pack acceptance',async()=>{
 const calls:RequestInit[]=[];
 const client=createGoogleAddressClient({apiKey:'synthetic-key',fetcher:async(url,options)=>{
  assert.equal(String(url),'https://addressvalidation.googleapis.com/v1:validateAddress');calls.push(options!);return Response.json(validationReply);
 }});
 assert.equal(typeof client.validate,'function');
 assert.deepEqual(await client.validate({selectedText:'Calle de Prueba 12, Madrid'}),{
  provider:'google',fields:{addressLine1:'Calle de Prueba 12',addressLine2:'2º B',postalCode:'28013',city:'Madrid',province:'Madrid',countryCode:'ES'},
 });
 assert.equal(calls.length,1);assert.equal(calls[0]!.redirect,'error');
 assert.deepEqual(JSON.parse(String(calls[0]!.body)),{address:{regionCode:'ES',addressLines:['Calle de Prueba 12, Madrid']}});
 const partial=createGoogleAddressClient({apiKey:'k',fetcher:async()=>Response.json({result:{address:{postalAddress:{regionCode:'ES'}}}})});
 assert.deepEqual(await partial.validate({selectedText:'Calle de Prueba'}),{
  provider:'google',fields:{addressLine1:'',addressLine2:null,postalCode:'',city:'',province:'',countryCode:'ES'},
 });
});

async function refuses(action:()=>Promise<unknown>,code:string,dispatched:boolean){
 await assert.rejects(action,(error:unknown)=>{
  assert.ok(error instanceof Error);assert.equal(error.message,code);
  assert.equal((error as Error&{dispatched:boolean}).dispatched,dispatched);
  for(const text of [String(error),error.stack??'',JSON.stringify(error)])for(const secret of ['synthetic-secret','PRIVATE-QUERY','PRIVATE-REPLY'])assert.equal(text.includes(secret),false);
  return true;
 });
}
test('invalid inputs cannot reach fetch, including UTF-8, language and validation boundaries',async()=>{
 let sends=0;const client=createGoogleAddressClient({apiKey:'k',fetcher:async()=>{sends++;return Response.json({});}});
 for(const input of [
  {query:'',language:'es'},{query:'x'.repeat(513),language:'es'},
  {query:'é'.repeat(257),language:'es'},{query:'x',language:'fr'},
 ])await refuses(()=>client.suggest(input as Parameters<typeof client.suggest>[0]),'invalid_input',false);
 assert.equal(typeof client.validate,'function');
 for(const selectedText of ['', 'x'.repeat(279),'😀'.repeat(129)])await refuses(()=>client.validate({selectedText}),'invalid_input',false);
 assert.equal(sends,0);
 assert.deepEqual(await client.suggest({query:'é'.repeat(256),language:'en'}),{provider:'google',candidates:[]});
 const valid=createGoogleAddressClient({apiKey:'k',fetcher:async()=>Response.json({result:{address:{postalAddress:{regionCode:'ES'}}}})});
 assert.equal((await valid.validate({selectedText:'x'.repeat(278)})).fields.countryCode,'ES');
 assert.equal((await valid.validate({selectedText:'😀'.repeat(128)})).fields.countryCode,'ES');
 assert.equal((await valid.validate({selectedText:'x'.repeat(200)+'😀'.repeat(78)})).fields.countryCode,'ES');
});
test('missing or foreign country, contradictory components and malformed replies cannot become drafts',async()=>{
 const replies=[{}, {result:{}}, {result:{address:{postalAddress:{}}}},
  {result:{address:{postalAddress:{regionCode:'PT'}}}},
  {result:{address:{...address,addressComponents:[...address.addressComponents.filter(c=>c.componentType!=='country'),{componentType:'country',componentName:{text:'Portugal'}}]}}},
  {result:{address:{...address,addressComponents:[...address.addressComponents,{componentType:'route',componentName:{text:'Other street'}}]}}},
  {result:{address:{...address,postalAddress:{...address.postalAddress,postalCode:123}}}},
 ];
 for(const reply of replies){
  const client=createGoogleAddressClient({apiKey:'k',fetcher:async()=>Response.json(reply)});
  assert.equal(typeof client.validate,'function');await refuses(()=>client.validate({selectedText:'PRIVATE-QUERY'}),'malformed',true);
 }
});
test('suggestions are bounded, empty stays empty and malformed or oversized replies fail without leaking',async()=>{
 for(const reply of [{},{suggestions:[]}]){
  const client=createGoogleAddressClient({apiKey:'k',fetcher:async()=>Response.json(reply)});
  assert.deepEqual(await client.suggest({query:'x',language:'es'}),{provider:'google',candidates:[]});
 }
 const list=createGoogleAddressClient({apiKey:'k',fetcher:async()=>Response.json({suggestions:Array.from({length:6},(_,i)=>({placePrediction:{text:{text:'Street '+i}}}))})});
 assert.deepEqual((await list.suggest({query:'x',language:'es'})).candidates,[{text:'Street 0'},{text:'Street 1'},{text:'Street 2'},{text:'Street 3'},{text:'Street 4'}]);
 for(const raw of ['PRIVATE-REPLY','null','{"suggestions":{}}','{"suggestions":[{"placePrediction":{"text":{"text":3}}}]}','{"error":"PRIVATE-REPLY"}', '{}'+ ' '.repeat(65535)]){
  const client=createGoogleAddressClient({apiKey:'synthetic-secret',fetcher:async()=>new Response(raw)});
  await refuses(()=>client.suggest({query:'PRIVATE-QUERY',language:'es'}),'malformed',true);
 }
 const exact=createGoogleAddressClient({apiKey:'k',fetcher:async()=>new Response('{}'+' '.repeat(65534))});
 assert.deepEqual(await exact.suggest({query:'x',language:'es'}),{provider:'google',candidates:[]});
});
test('a real HTTP redirect is not followed with the provider key',async()=>{
 const paths:string[]=[];
 const server=createServer((request,response)=>{
  paths.push(request.url!);assert.equal(request.headers['x-goog-api-key'],'synthetic-key');
  response.writeHead(302,{location:'/steal'});response.end();
 });
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 const address=server.address();assert.ok(address&&typeof address!=='string');
 try{
  const client=createGoogleAddressClient({apiKey:'synthetic-key',fetcher:(url,options)=>{
   assert.equal(String(url),'https://places.googleapis.com/v1/places:autocomplete');
   return fetch(`http://127.0.0.1:${address.port}/autocomplete`,options);
  }});
  await refuses(()=>client.suggest({query:'x',language:'es'}),'unavailable',true);
  assert.deepEqual(paths,['/autocomplete']);
 }finally{server.closeAllConnections();await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
});
test('provider failures are fixed, classified and never retried, while pre-dispatch cancellation sends nothing',async()=>{
 for(const [status,code] of [[400,'refused'],[401,'refused'],[403,'refused'],[429,'rate_limited'],[503,'unavailable'],[302,'refused']] as const){
  let sends=0;const client=createGoogleAddressClient({apiKey:'synthetic-secret',fetcher:async()=>{sends++;return new Response('PRIVATE-REPLY',{status});}});
  await refuses(()=>client.suggest({query:'PRIVATE-QUERY',language:'es'}),code,true);assert.equal(sends,1);
 }
 let sends=0;const broken=createGoogleAddressClient({apiKey:'synthetic-secret',fetcher:async()=>{sends++;throw new Error('synthetic-secret PRIVATE-QUERY');}});
 await refuses(()=>broken.suggest({query:'PRIVATE-QUERY',language:'es'}),'unavailable',true);assert.equal(sends,1);
 const stopped=new AbortController();stopped.abort(new Error('synthetic-secret'));
 const client=createGoogleAddressClient({apiKey:'k',fetcher:async()=>{sends++;return Response.json({});}});
 await refuses(()=>client.suggest({query:'x',language:'es'},stopped.signal),'cancelled',false);assert.equal(sends,1);
});
test('Google refusals log only the HTTP status and recognised error codes',async(t)=>{
 const log=t.mock.method(console,'warn',()=>{});
 const info={'@type':'type.googleapis.com/google.rpc.ErrorInfo',domain:'googleapis.com',reason:'API_KEY_INVALID',
  metadata:{service:'places.googleapis.com',key:'synthetic-secret',input:'PRIVATE-QUERY'}};
 const reply=(status:string,details:unknown[])=>({error:{code:400,status,details,message:'synthetic-secret PRIVATE-QUERY'}});
 for(const [body,httpStatus,errorCode] of [
  [JSON.stringify(reply('INVALID_ARGUMENT',[info])),400,'refused'],
  [JSON.stringify(reply('INVALID_ARGUMENT',[{...info,domain:'example.com'}])),400,'refused'],
  [JSON.stringify(reply('INVALID_ARGUMENT',[{...info,'@type':'type.googleapis.com/google.rpc.Help'}])),400,'refused'],
  [JSON.stringify(reply('PRIVATE_STATUS',[{...info,reason:'PRIVATE_REASON'}])),400,'refused'],
  ['PRIVATE-REPLY',429,'rate_limited'],
 ] as const){
  const client=createGoogleAddressClient({apiKey:'synthetic-secret',fetcher:async()=>new Response(body,{status:httpStatus})});
  await refuses(()=>client.suggest({query:'PRIVATE-QUERY',language:'es'}),errorCode,true);
 }
 t.mock.timers.enable({apis:['setTimeout']});
 let cancelled=false;
 const stalled=createGoogleAddressClient({apiKey:'synthetic-secret',fetcher:async()=>new Response(
  new ReadableStream({cancel(){cancelled=true;}}),{status:403},
 )});
 const pending=refuses(()=>stalled.suggest({query:'PRIVATE-QUERY',language:'es'}),'refused',true);
 await new Promise<void>(resolve=>setImmediate(resolve));
 t.mock.timers.tick(5000);
 assert.equal(cancelled,true);
 await pending;
 assert.deepEqual(log.mock.calls.map(call=>call.arguments),[
  ['Google address lookup refused',{httpStatus:400,status:'INVALID_ARGUMENT',reason:'API_KEY_INVALID'}],
  ['Google address lookup refused',{httpStatus:400,status:'INVALID_ARGUMENT'}],
  ['Google address lookup refused',{httpStatus:400,status:'INVALID_ARGUMENT'}],
  ['Google address lookup refused',{httpStatus:400}],
  ['Google address lookup refused',{httpStatus:429}],
  ['Google address lookup refused',{httpStatus:403}],
 ]);
});
test('the five-second deadline includes headers and a body that never finishes',async(t)=>{
 t.mock.timers.enable({apis:['setTimeout']});
 for(const stage of ['headers','body']){
  let cancelled=false;
  const client=createGoogleAddressClient({apiKey:'k',fetcher:async(_url,options)=>{
   if(stage==='headers')return new Promise<Response>((_resolve,reject)=>options!.signal!.addEventListener('abort',()=>reject(new Error('PRIVATE-REPLY')),{once:true}));
   return new Response(new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode('{'));},cancel(){cancelled=true;}}));
  }});
  let settled=false;
  const pending=refuses(()=>client.suggest({query:'x',language:'es'}),'timeout',true).then(()=>{settled=true;});
  await new Promise<void>(resolve=>setImmediate(resolve));t.mock.timers.tick(4999);
  await new Promise<void>(resolve=>setImmediate(resolve));assert.equal(settled,false);t.mock.timers.tick(1);
  await pending;if(stage==='body')assert.equal(cancelled,true);
 }
});
test('cancellation after dispatch cancels the active body and stays an uncertain send',async()=>{
 const stop=new AbortController();let cancelled=false;
 const client=createGoogleAddressClient({apiKey:'k',fetcher:async()=>new Response(new ReadableStream({cancel(){cancelled=true;}}))});
 const pending=refuses(()=>client.suggest({query:'x',language:'es'},stop.signal),'cancelled',true);
 await new Promise<void>(resolve=>setImmediate(resolve));stop.abort(new Error('synthetic-secret'));
 await new Promise<void>(resolve=>setImmediate(resolve));assert.equal(cancelled,true);
 await pending;assert.equal(cancelled,true);
});
test('invalid credentials or a missing injected transport fail locally without exposing the key',()=>{
 for(const options of [{apiKey:'',fetcher:fetch},{apiKey:'synthetic-secret\nPRIVATE-QUERY',fetcher:fetch},{apiKey:'synthetic-secret'}]){
  assert.throws(()=>createGoogleAddressClient(options as Parameters<typeof createGoogleAddressClient>[0]),(error:unknown)=>{
   assert.ok(error instanceof Error);assert.equal(error.message,'invalid_input');
   assert.equal((error as Error&{dispatched:boolean}).dispatched,false);
   assert.equal(error.stack?.includes('synthetic-secret'),false);return true;
  });
 }
});

test('Spain drafts accept the provider’s Catalan and Basque country labels',async()=>{
 for(const country of ['Espanya','Espainia']){
  const addressComponents=address.addressComponents.map(part=>part.componentType==='country'?{...part,componentName:{text:country}}:part);
  const client=createGoogleAddressClient({apiKey:'k',fetcher:async()=>Response.json({result:{address:{...address,addressComponents}}})});
  assert.equal((await client.validate({selectedText:'Calle de Prueba 12'})).fields.countryCode,'ES');
 }
});

test('the validated postal street line fills a draft when Google omits the route component',async()=>{
 const client=createGoogleAddressClient({apiKey:'k',fetcher:async()=>Response.json({result:{address:{
  postalAddress:{regionCode:'ES',postalCode:'28013',locality:'Madrid',addressLines:['Calle de Prueba 12']},
  addressComponents:[{componentType:'street_number',componentName:{text:'12'}}],
 }}})});
 assert.equal((await client.validate({selectedText:'Calle de Prueba 12'})).fields.addressLine1,'Calle de Prueba 12');
});

test('the Spanish postal province fills a draft when Google omits the province component',async()=>{
 const client=createGoogleAddressClient({apiKey:'k',fetcher:async()=>Response.json({result:{address:{
  postalAddress:{regionCode:'ES',postalCode:'51001',locality:'Ceuta',administrativeArea:'Ceuta'},
 }}})});
 assert.equal((await client.validate({selectedText:'Plaza de Prueba 1, Ceuta'})).fields.province,'Ceuta');
});

test('the postal street fallback preserves a structured route with or without a number',async()=>{
 for(const number of [undefined,'12']){
  const addressComponents=[{componentType:'route',componentName:{text:'Camino Real'}}];
  if(number)addressComponents.push({componentType:'street_number',componentName:{text:number}});
  const client=createGoogleAddressClient({apiKey:'k',fetcher:async()=>Response.json({result:{address:{
   postalAddress:{regionCode:'ES',addressLines:['Finca Mayor 12']},addressComponents,
  }}})});
  const draft=await client.validate({selectedText:'Camino Real'});
  assert.equal(draft.fields.addressLine1,number?'Camino Real 12':'Camino Real');
 }
});

test('the postal line can supply the missing number for the same structured street',async()=>{
 const client=createGoogleAddressClient({apiKey:'k',fetcher:async()=>Response.json({result:{address:{
  postalAddress:{regionCode:'ES',addressLines:['Calle de Prueba 12']},
  addressComponents:[{componentType:'route',componentName:{text:'Calle de Prueba'}}],
 }}})});
 const draft=await client.validate({selectedText:'Calle de Prueba 12'});
 assert.equal(draft.fields.addressLine1,'Calle de Prueba 12');
});
