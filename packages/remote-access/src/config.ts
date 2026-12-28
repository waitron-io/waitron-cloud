import {publicNames,isHostedStaffRoute,type HostedStaffRoute,isAddress,isHostname,isPeerKey,isUuid,type GatewayRoute} from './manifest.ts';
import {isIP} from 'node:net';
export interface TrafficRenderOptions {socket:string;operationalSources:readonly string[]}
export const gatewayAlpnPort=8445;
export const guestConnections=400;
const staffConnectionsPerVenue=80;
// A venue's phones share one address: 60 of them, each with this many requests open, fit under the address's limit.
const requestsPerConnection=4,requestsPerAddress=250;
export const guestMenuAuthority={host:'10.79.0.3',port:3445,gateway:'10.79.0.4'};
interface HaproxyOptions {limitSocket?:string;alpnPort?:number;port:number;publicTlsPort:number;gatePort:number;certificateDirectory:string;traffic?:TrafficRenderOptions;proxySource?:string;guestOnly?:boolean;retryNames?:string[];hostedStaff?:HostedStaffRoute}
export function gatewayLiveGuestMenu(env:NodeJS.ProcessEnv,metered:boolean):boolean{
 const value=env.GATEWAY_LIVE_GUEST_MENU??'0';
 if(value==='0')return false;
 if(value!=='1')throw new Error('invalid_guest_menu_switch');
 if(metered)throw new Error('guest_menu_metering_incompatible');
 if(env.NODE_ENV==='production'||env.CLOUD_VENUE_SERVICE_LEVELS!=='test'||(env.CLOUD_TEST_SERVICE_PLANS??'0')!=='0')
  throw new Error('guest_menu_test_mode_required');
 return true;
}
export function gatewayProductionGuestMenu(env:NodeJS.ProcessEnv,metered:boolean):boolean{
 const value=env.GATEWAY_PRODUCTION_GUEST_MENU??'0';
 if(value==='0')return false;
 if(value!=='1')throw new Error('invalid_guest_menu_switch');
 if(env.GATEWAY_LIVE_GUEST_MENU!==undefined&&env.GATEWAY_LIVE_GUEST_MENU!=='0')
  throw new Error('guest_menu_switch_conflict');
 if(metered)throw new Error('guest_menu_metering_incompatible');
 if(env.NODE_ENV!=='production'||(env.CLOUD_VENUE_SERVICE_LEVELS??'0')!=='0'||(env.CLOUD_TEST_SERVICE_PLANS??'0')!=='0')
  throw new Error('guest_menu_production_mode_required');
 return true;
}
export function validateTrafficRenderOptions(value:TrafficRenderOptions):void{
 if(!value||typeof value.socket!=='string'||value.socket.length>100||!/^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.sock$/.test(value.socket)
  ||!Array.isArray(value.operationalSources)||value.operationalSources.length<1||value.operationalSources.length>64
  ||new Set(value.operationalSources).size!==value.operationalSources.length||value.operationalSources.some(source=>typeof source!=='string'||isIP(source)===0))throw new Error('invalid_traffic_options');
}
function validate(routes:GatewayRoute[]){
 if(routes.length>64)throw new Error('invalid_routes');const hosts=new Set(),addresses=new Set();
 for(const r of routes){if(!isUuid(r.installationId)||!isUuid(r.venueId)||!isHostname(r.staffHostname)||!isHostname(r.publicHostname)||r.staffHostname===r.publicHostname
  ||hosts.has(r.staffHostname)||hosts.has(r.publicHostname)||!isAddress(r.address)||addresses.has(r.address)||!isPeerKey(r.peerPublicKey)||!Number.isInteger(r.port)||r.port<1||r.port>65535)throw new Error('invalid_route');
  hosts.add(r.staffHostname);hosts.add(r.publicHostname);addresses.add(r.address);
  if(r.printedHostname!==undefined){
   if(!isHostname(r.printedHostname)||hosts.has(r.printedHostname))throw new Error('invalid_route');
   hosts.add(r.printedHostname);
  }}
}
export function renderHaproxy(routes:GatewayRoute[],o:HaproxyOptions):string{
 const alpnPort=o.alpnPort??gatewayAlpnPort,ports=[o.port,o.publicTlsPort,o.gatePort,alpnPort];
 const hosted=o.hostedStaff;
 const busy=o.proxySource&&o.guestOnly&&routes.length;
 const socket=o.limitSocket;
 if(socket!==undefined&&(!busy||o.traffic||socket.length>100||!/^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.sock$/.test(socket)))throw new Error('invalid_gateway_options');
 if(busy)ports.push(8446,8081);
 if(hosted&&(o.traffic||o.guestOnly||!isHostedStaffRoute(hosted)))throw new Error('invalid_gateway_options');
 validate(routes);if(!ports.every(p=>Number.isInteger(p)&&p>0&&p<=65535)||new Set(ports).size!==ports.length||!/^\/[A-Za-z0-9_/-]+$/.test(o.certificateDirectory))throw new Error('invalid_gateway_options');
 if(o.traffic)validateTrafficRenderOptions(o.traffic);
 if(o.proxySource!==undefined&&isIP(o.proxySource)!==4)throw new Error('invalid_gateway_options');
 // PROXY headers are decoded after connection rules; session rules see the caller.
 const sourcePhase=o.proxySource?'session':'connection';
 const name=(r:GatewayRoute,kind:'user'|'ops',channel:'staff'|'public')=>`traffic_${kind}_${channel}_${r.installationId.replaceAll('-','')}`;
 const selectors=o.traffic?routes.map(r=>[
  `  use_backend ${name(r,'ops','staff')} if traffic_operational { req.ssl_sni -m str ${r.staffHostname} }`,
  `  use_backend ${name(r,'ops','public')} if traffic_operational { req.ssl_sni -m str ${publicNames(r).join(' ')} }`,
  `  use_backend ${name(r,'user','staff')} if { req.ssl_sni -m str ${r.staffHostname} }`,
  `  use_backend ${name(r,'user','public')} if { req.ssl_sni -m str ${publicNames(r).join(' ')} }`,
 ].join('\n')).join('\n'):routes.flatMap(r=>[
  ...(o.guestOnly?[]:[`  use_backend venue_${r.installationId.replaceAll('-','')} if { req.ssl_sni -m str ${r.staffHostname} }`]),
  `  use_backend public_tls if { req.ssl_sni -m str ${publicNames(r).join(' ')} }`,
 ]).join('\n');
 const retries=(o.retryNames??[]).map(name=>{
  if(!isHostname(name))throw new Error('invalid_gateway_options');
  return '  use_backend public_tls if { req.ssl_sni -m str '+name+' }\n';
 }).join('');
 const backends=o.traffic?routes.map(r=>(['user','ops'] as const).map(kind=>`backend ${name(r,kind,'staff')}
  server venue ${r.address}:${r.port} maxconn ${staffConnectionsPerVenue}
backend ${name(r,kind,'public')}
  server edge 127.0.0.1:${o.publicTlsPort} send-proxy-v2 maxconn 128`).join('\n')).join('\n'):o.guestOnly?'':routes.map(r=>`backend venue_${r.installationId.replaceAll('-','')}
  server venue ${r.address}:${r.port} maxconn ${staffConnectionsPerVenue}`).join('\n');
 // Count the original source separately for each staff name, before it takes a venue slot.
 const staffRoutes=o.guestOnly?[]:routes;
 const staffTable=(r:GatewayRoute)=>'staff_sources_'+r.installationId.replaceAll('-','');
 const staffLimits=staffRoutes.map(r=>`  tcp-request content track-sc2 src,ipmask(32,64) table ${staffTable(r)} if { req.ssl_sni -m str ${r.staffHostname} }
  tcp-request content reject if { sc2_conn_cur gt 64 } { req.ssl_sni -m str ${r.staffHostname} }
`).join('');
 const staffTables=staffRoutes.map(r=>`backend ${staffTable(r)}
  stick-table type ipv6 size 2048 expire 1m store conn_cur
`).join('');
 // Split counters share the original destination ceilings across user and operational backends.
 const limits=o.traffic?routes.map(r=>`  tcp-request content track-sc1 str(staff_${r.installationId.replaceAll('-','')}) table traffic_connection_limits if { req.ssl_sni -m str ${r.staffHostname} }
  tcp-request content reject if { sc1_conn_cur gt ${staffConnectionsPerVenue} } { req.ssl_sni -m str ${r.staffHostname} }
  tcp-request content track-sc1 str(public) table traffic_connection_limits if { req.ssl_sni -m str ${publicNames(r).join(' ')} }
  tcp-request content reject if { sc1_conn_cur gt 128 } { req.ssl_sni -m str ${publicNames(r).join(' ')} }`).join('\n')+'\n':'';
 // Every guest connection counts twice, at ingress and at public_https. Staff share the same total.
 return `global
  maxconn ${2*guestConnections+300}
  hard-stop-after 5s
  tune.h2.fe.max-concurrent-streams ${requestsPerConnection}
  log stdout format raw local0
${o.traffic?`  stats socket ${o.traffic.socket} mode 600 level operator\n`:socket?`  stats socket ${socket} mode 600 level operator\n`:''}defaults
  mode tcp
  timeout connect 3s
  timeout client 60s
  timeout server 60s
frontend ingress
  bind :${o.port}
  stick-table type ipv6 size 10000 expire 1m store conn_cur,conn_rate(10s)
${o.proxySource?`  tcp-request connection expect-proxy layer4 if { src ${o.proxySource} }\n`:''}  tcp-request ${sourcePhase} track-sc0 src,ipmask(32,64)
${socket?'  tcp-request session track-sc2 str(open) table guest_limits if { sc0_conn_cur gt 200 }\n':''}  tcp-request ${sourcePhase} reject if { sc0_conn_cur gt 200 }
${socket?'  tcp-request session track-sc2 str(burst) table guest_limits if { sc0_conn_rate gt 400 }\n':''}  tcp-request ${sourcePhase} reject if { sc0_conn_rate gt 400 }
  tcp-request inspect-delay 5s
${staffLimits}${limits}  tcp-request content accept if { req.ssl_hello_type 1 }
${o.traffic?`  acl traffic_operational src ${o.traffic.operationalSources.join(' ')}\n`:''}  use_backend acme_alpn if { req.ssl_alpn -m str acme-tls/1 }
${selectors}
${retries}${hosted?`  use_backend hosted_staff if { req.ssl_sni -m str ${hosted.hostname} }\n`:``}  default_backend denied
backend denied
  tcp-request content reject
backend acme_alpn
  timeout server 3s
  server alpn 127.0.0.1:${alpnPort} maxconn 16
${socket?'backend guest_limits\n  stick-table type string size 3 store conn_cnt,conn_cur\n':''}backend public_tls
${socket?'  tcp-request content track-sc2 str(active) table guest_limits\n':''}  server edge 127.0.0.1:${o.publicTlsPort} send-proxy-v2 maxconn ${guestConnections}
${busy?`frontend busy_guest
  bind :8446 ssl crt ${o.certificateDirectory} strict-sni
  mode http
  timeout client 3s
  timeout http-request 3s
  tcp-request connection reject unless { src ${o.proxySource} }
  tcp-request connection expect-proxy layer4
${routes.map(r=>'  acl busy_name ssl_fc_sni -m str '+publicNames(r).join(' ')).join('\n')}
  tcp-request content reject unless busy_name
  http-request set-header X-Waitron-SNI %[ssl_fc_sni]
  option httpclose
  default_backend busy_answer
backend busy_answer
  mode http
  timeout server 3s
  server busy 127.0.0.1:8081
`:''}frontend public_https
  bind 127.0.0.1:${o.publicTlsPort} accept-proxy ssl crt ${o.certificateDirectory} strict-sni
  mode http
  timeout http-request 10s
  timeout http-keep-alive 10s
  stick-table type ipv6 size 10000 expire 1m store conn_cur
  http-request track-sc1 src,ipmask(32,64)
  http-request deny deny_status 429 content-type application/json string '{"error":{"code":"limit.reached","params":{}}}' hdr Retry-After 1 hdr Cache-Control no-store if { sc1_conn_cur gt ${requestsPerAddress} } { path_beg /_order/api/ }
  http-request deny deny_status 429 content-type text/plain string 'Too Many Requests' hdr Retry-After 1 if { sc1_conn_cur gt ${requestsPerAddress} }
  http-request set-header X-Waitron-Client-IP %[src]
  http-request set-header X-Waitron-SNI %[ssl_fc_sni]
  http-request del-header Forwarded
  http-request del-header X-Forwarded-For
  default_backend public_gate
backend public_gate
  mode http
  server gate 127.0.0.1:${o.gatePort} maxconn ${guestConnections}
${backends}
${staffTables}${hosted?`backend hosted_staff\n  server till ${hosted.address}:${hosted.port} maxconn 32\n`:``}${o.traffic?'backend traffic_connection_limits\n  stick-table type string len 64 size 128 store conn_cur\n':''}`;
}
export function renderWireGuard(routes:GatewayRoute[]):string{
 validate(routes);return routes.map(r=>`[Peer]\nPublicKey = ${r.peerPublicKey}\nAllowedIPs = ${r.address}/32\n`).join('\n');
}
