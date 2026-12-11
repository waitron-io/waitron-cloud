import {createRoute53DnsProvider} from './route53-dns.ts';

const zones=[{zoneId:process.env.CLOUD_DNS_ZONE_ID??'',suffix:process.env.CLOUD_DNS_SUFFIX??''}];
const zoneId=process.env.CLOUD_DNS_PREPARATION_ZONE_ID,suffix=process.env.CLOUD_DNS_PREPARATION_SUFFIX;
if(zoneId!==undefined||suffix!==undefined)zones.push({zoneId:zoneId??'',suffix:suffix??''});
export default createRoute53DnsProvider(zones);
