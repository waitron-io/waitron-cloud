import {isUuid} from './manifest.ts';
/** An absent collectionPhone means the box still uses redirects. Null means no number to call. */
export interface VenueContact {name:string|null;phone:string|null;takesCollection:boolean|null;fromCollection:boolean;collectionPhone?:string|null;collectionName?:string|null;bookingName?:string|null;bookingPhone?:string|null}
function nameFrom(value:unknown):string|null{
 const name=typeof value==='string'?value.trim():'';
 return name&&name.length<=200?name:null;
}
/** Waitron's own rule for a telephone number, with the 30 characters it allows on a receipt. */
function phoneFrom(value:unknown):string|null{
 if(typeof value!=='string'||value.length>30||!/^\+?[\d ().-]+$/.test(value))return null;
 const digits=value.replace(/\D/g,'').length;
 return digits>=6&&digits<=15?value:null;
}
export class VenueContacts {
 #venues=new Map<string,VenueContact>();
 get(venueId:string):Readonly<VenueContact>|undefined{return this.#venues.get(venueId);}
 drop(venueId:string){this.#venues.delete(venueId);}
 learn(venueId:string,collection:boolean|'booking',body:Buffer){
  let venue:{name?:unknown;phone?:unknown}|undefined;
  try{venue=JSON.parse(body.toString())?.venue;}catch{return;}
  if(typeof venue?.name!=='string')return;
  const known=this.#venues.get(venueId),takesCollection=known?.takesCollection??null;
  if(collection==='booking'){
   this.#venues.set(venueId,{name:null,phone:null,fromCollection:false,takesCollection,...known,
    bookingName:nameFrom(venue.name),bookingPhone:phoneFrom(venue.phone)});
   return;
  }
  if(known?.collectionPhone!==undefined){
   if(collection&&known.collectionPhone&&known.collectionPhone===phoneFrom(venue.phone))
    this.#venues.set(venueId,{...known,collectionName:nameFrom(venue.name)});
   if(!collection)this.#venues.set(venueId,{...known,name:nameFrom(venue.name),phone:phoneFrom(venue.phone)});
   return;
  }
  if(!collection&&known?.fromCollection&&takesCollection!==false)return;
  this.#venues.set(venueId,{...known,name:nameFrom(venue.name),phone:phoneFrom(venue.phone),takesCollection,fromCollection:collection});
 }
 setTakesCollection(venueId:string,takesCollection:boolean,...signal:[]|[phone:unknown]){
  const known=this.#venues.get(venueId);
  const contact:VenueContact={name:null,phone:null,fromCollection:false,...known,takesCollection};
  if(signal.length){
   if(contact.fromCollection)Object.assign(contact,{name:null,phone:null,fromCollection:false});
   contact.collectionPhone=takesCollection?phoneFrom(signal[0]):null;
   if(contact.collectionPhone!==known?.collectionPhone){
    if(contact.collectionPhone&&known?.fromCollection&&known.phone===contact.collectionPhone)contact.collectionName=known.name;
    else delete contact.collectionName;
   }
  }else{
   delete contact.collectionPhone;
   delete contact.collectionName;
  }
  this.#venues.set(venueId,contact);
 }
 /** An expired list empties the routes, so they are read before asking whether the list is still in force. */
 keepListed(authority:{readonly routes:{venueId:string}[];readonly hasAuthority:boolean}){
  const listed=new Set(authority.routes.map(route=>route.venueId));
  if(authority.hasAuthority)for(const venueId of this.#venues.keys())if(!listed.has(venueId))this.drop(venueId);
 }
 get text():string{return JSON.stringify(Object.fromEntries(this.#venues));}
 /** Throws on `null` and on text that is not JSON; skips an entry a fresh reply could not have left. */
 load(text:string){
  for(const [venueId,saved] of Object.entries(JSON.parse(text) as Record<string,Partial<VenueContact>|null>)){
   const name=nameFrom(saved?.name),phone=phoneFrom(saved?.phone),takesCollection=saved?.takesCollection,fromCollection=saved?.fromCollection;
   if(isUuid(venueId)&&name===saved?.name&&phone===saved?.phone&&(takesCollection===null||typeof takesCollection==='boolean')&&typeof fromCollection==='boolean')
    this.#venues.set(venueId,{name,phone,takesCollection,fromCollection,
     ...saved.bookingName!==undefined&&{bookingName:nameFrom(saved.bookingName),bookingPhone:phoneFrom(saved.bookingPhone)},
     ...saved.collectionPhone!==undefined&&{collectionPhone:takesCollection?phoneFrom(saved.collectionPhone):null,
      ...saved.collectionName!==undefined&&{collectionName:nameFrom(saved.collectionName)}}});
  }
 }
}
