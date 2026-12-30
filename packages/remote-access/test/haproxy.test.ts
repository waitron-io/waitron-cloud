import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {randomUUID,randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {guestConnections,renderHaproxy,renderWireGuard} from '../src/config.ts';
const route={installationId:randomUUID(),venueId:randomUUID(),staffHostname:'staff.sol.example.test',publicHostnames:['sol.example.test'],address:'10.77.0.2',port:443,peerPublicKey:randomBytes(32).toString('base64')};
test('staff routing is exact and public TLS terminates on a separate trusted proxy hop',()=>{
 const config=renderHaproxy([route],{port:8443,publicTlsPort:8444,gatePort:8080,certificateDirectory:'/run/public-certs'});
 assert.match(config,/req.ssl_sni -m str staff.sol.example.test/);assert.match(config,/default_backend denied/);
 assert.match(config,/tcp-request connection reject if.*conn_cur/);assert.match(config,/server venue 10.77.0.2:443 maxconn 80/);
 assert.match(config,/send-proxy-v2/);assert.match(config,/accept-proxy ssl crt \/run\/public-certs/);
 assert.match(config,/set-header X-Waitron-Client-IP %\[src\]/);assert.match(config,/set-header X-Waitron-SNI %\[ssl_fc_sni\]/);
 assert.doesNotMatch(config,/staff.*\.pem/);
 assert.throws(()=>renderHaproxy([{...route,staffHostname:'bad\nbackend unsafe'}],{port:8443,publicTlsPort:8444,gatePort:8080,certificateDirectory:'/run/public-certs'}),/invalid/);
});
test('WireGuard exports only exact peer addresses and no private venue keys',()=>{
 const config=renderWireGuard([route]);assert.match(config,/AllowedIPs = 10.77.0.2\/32/);assert.match(config,/PublicKey = /);assert.doesNotMatch(config,/PrivateKey|0.0.0.0/);
});

test('ACME checks select the loopback backend before staff and public routes in both modes', () => {
 const options={port:443,publicTlsPort:8444,gatePort:8080,certificateDirectory:'/run/public-certs'};
 for(const traffic of [undefined,{socket:'/run/gateway.sock',operationalSources:['127.0.0.1']}]) {
  const config=renderHaproxy([route],{...options,traffic});
  assert.match(config.match(/^  use_backend .*$/m)?.[0] ?? '', /^  use_backend acme_alpn if \{ req\.ssl_alpn -m str acme-tls\/1 \}$/);
  assert.match(config,/^backend acme_alpn\n  timeout server 3s\n  server alpn 127\.0\.0\.1:8445 maxconn 16$/m);
 }
 assert.throws(()=>renderHaproxy([],{...options,alpnPort:options.gatePort}),/invalid_gateway_options/);
 assert.throws(()=>renderHaproxy([],{...options,publicTlsPort:8445}),/invalid_gateway_options/);
});

test('hosted tills use exact staff TLS passthrough to the private venue port',()=>{
 const venueId='00000000-0000-4000-8000-000000000115',hostname=`staff-v-${venueId}.example.test`;
 const hostedStaff={venueId,hostname,address:'10.80.115.2',port:8443 as const};
 const options={port:443,publicTlsPort:8444,gatePort:8080,certificateDirectory:'/run/public-certs',hostedStaff};
 const config=renderHaproxy([],options);
 assert.ok(config.includes(`use_backend hosted_staff if { req.ssl_sni -m str ${hostname} }`));
 assert.match(config,/^backend hosted_staff\n  server till 10\.80\.115\.2:8443 maxconn 32$/m);
 assert.throws(()=>renderHaproxy([],{...options,guestOnly:true}),/invalid_gateway_options/);
 assert.throws(()=>renderHaproxy([],{...options,traffic:{socket:'/run/gateway.sock',operationalSources:['127.0.0.1']}}),/invalid_gateway_options/);
});

test('400 guests, 200 of them from one address, leave staff their share of the gateway’s connections',()=>{
 const config=renderHaproxy([route],{port:8443,publicTlsPort:8444,gatePort:8080,certificateDirectory:'/run/public-certs'});
 assert.equal(guestConnections,400);
 assert.match(config,/^global\n  maxconn 1100$/m);
 assert.match(config,/^  tcp-request connection reject if \{ sc0_conn_cur gt 200 \}\n  tcp-request connection reject if \{ sc0_conn_rate gt 400 \}$/m);
 assert.match(config,/^  tune\.h2\.fe\.max-concurrent-streams 4$/m);
 assert.match(config,/^  stick-table type ipv6 size 10000 expire 1m store conn_cur,conn_rate\(10s\)\n  tcp-request connection track-sc0 src,ipmask\(32,64\)$/m);
 assert.match(config,/^  stick-table type ipv6 size 10000 expire 1m store conn_cur\n  http-request track-sc1 src,ipmask\(32,64\)$/m);
 assert.deepEqual(config.match(/^  http-request deny .*$/gm)?.map(rule=>rule.replace(/ deny_status 429 .* if /,' 429 if ')),
  ['  http-request deny 429 if { sc1_conn_cur gt 250 } { path_beg /_order/api/ /_book/api/ }','  http-request deny 429 if { sc1_conn_cur gt 250 }']);
 assert.match(config,/^backend public_tls\n  server edge 127\.0\.0\.1:8444 send-proxy-v2 maxconn 400$/m);
 assert.match(config,/^  server gate 127\.0\.0\.1:8080 maxconn 400$/m);
});

test('the printed and preferred names reach the same guest proxy and busy page',()=>{
 const both={...route,publicHostnames:[...route.publicHostnames,'v-'+route.venueId+'.example.test']};
 const options={port:443,publicTlsPort:8444,gatePort:8080,certificateDirectory:'/run/public-certs',guestOnly:true,proxySource:'127.0.0.1'};
 const lines=renderHaproxy([both],options).split('\n');
 const metered=renderHaproxy([both],{...options,guestOnly:false,traffic:{socket:'/run/gateway.sock',operationalSources:['127.0.0.1']}}).split('\n');
 for(const host of both.publicHostnames){
  for(const rule of ['use_backend traffic_user_public_','use_backend traffic_ops_public_','track-sc1 str(public)','sc1_conn_cur gt 128'])
   assert.ok(metered.some(line=>line.includes(rule)&&line.split(' ').includes(host)),rule+' '+host);
  for(const rule of ['use_backend public_tls','acl busy_name'])
   assert.ok(lines.some(line=>line.includes(rule)&&line.split(' ').includes(host)),rule+' '+host);
 }
 assert.throws(()=>renderHaproxy([{...both,publicHostnames:[...route.publicHostnames,'bad name']}],options),/invalid_route/);
});

test('through the real proxy, a guest who leaves while their send waits sends nothing',{timeout:240000},t=>{
 const root=fileURLToPath(new URL('../../../',import.meta.url)),tag='cloud-left-guest-'+randomUUID();
 const docker=(args:string[],timeout=30000)=>execFileSync('docker',args,{cwd:root,timeout,maxBuffer:8*1024*1024,stdio:['ignore','pipe','pipe']});
 let image=false,container=false;
 try{
  docker(['build','-f','deploy/local-remote/Dockerfile','-t',tag,'.'],150000);image=true;
  // The traffic fixtures check that no other container changes, except those with this label.
  docker(['create','--name',tag,'--label','io.waitron.traffic-owner='+tag,'--network','none','--memory=384m','--cpus=1',tag,'node','--test','--test-reporter=tap','--test-timeout=25000','test/fixtures/left-guest-haproxy.ts']);container=true;
  docker(['cp','packages/remote-access/test',tag+':/app/test']);
  const result=spawnSync('docker',['start','--attach',tag],{cwd:root,timeout:45000,maxBuffer:8*1024*1024,encoding:'utf8'});
  for(const line of (result.stdout+result.stderr).split('\n'))t.diagnostic(line);
  if(result.error)throw result.error;
  assert.equal(result.status,0);assert.match(result.stdout,/^# pass 1$/m);assert.match(result.stdout,/^# fail 0$/m);assert.match(result.stdout,/^# skipped 0$/m);
 }finally{
  try{if(container)docker(['rm','--force',tag]);}finally{if(image)docker(['image','rm',tag]);}
 }
});
