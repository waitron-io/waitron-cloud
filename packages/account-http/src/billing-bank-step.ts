export type BankStep='unavailable'|{mechanism:string[];redirect_url:string;method:'POST';url:string;payload:Record<string,string>};
export const testBankOrigin='https://eu-test.oppwa.com';

export function validBankStep(value:unknown):value is Exclude<BankStep,'unavailable'>{
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const {mechanism,method,url,payload,redirect_url}=value as Partial<Exclude<BankStep,'unavailable'>>;
 if(!Array.isArray(mechanism)||!mechanism.every(m=>typeof m==='string')||!mechanism.some(m=>m==='iframe'||m==='browser'))return false;
 if(typeof redirect_url!=='string'||!redirect_url.endsWith('/account/billing/bank-return'))return false;
 if(method!=='POST'||typeof url!=='string'||!url.startsWith(testBankOrigin+'/'))return false;
 if(!payload||typeof payload!=='object'||Array.isArray(payload))return false;
 const fields=Object.entries(payload);
 return fields.length>0&&fields.every(([key,field])=>key.length>0&&typeof field==='string');
}
