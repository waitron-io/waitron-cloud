export type BankStep={mechanism:'iframe';method:'POST';url:string;payload:Record<string,string>};
export const testBankOrigin='https://eu-test.oppwa.com';

export function validBankStep(value:unknown):value is BankStep{
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==4)return false;
 const {mechanism,method,url,payload}=value as Partial<BankStep>;
 if(mechanism!=='iframe'||method!=='POST'||typeof url!=='string'||!url.startsWith(testBankOrigin+'/'))return false;
 if(!payload||typeof payload!=='object'||Array.isArray(payload))return false;
 const fields=Object.entries(payload);
 return fields.length>0&&fields.every(([key,field])=>key.length>0&&typeof field==='string');
}
