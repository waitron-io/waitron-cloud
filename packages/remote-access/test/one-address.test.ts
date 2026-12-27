import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';

// Every phone on a venue's Wi-Fi shares one address, and so does an attacker. A missing image or proxy is a failure.
test('the rendered proxy keeps one address from taking every guest’s place',{timeout:320000},t=>{
 const root=fileURLToPath(new URL('../../../',import.meta.url)),tag='cloud-one-address-'+randomUUID(),fixture='test/fixtures/one-address-haproxy.ts';
 const docker=(args:string[],timeout=30000)=>execFileSync('docker',args,{cwd:root,timeout,maxBuffer:8*1024*1024,stdio:['ignore','pipe','pipe']}).toString().trim();
 let image=false,container=false;
 try{
  docker(['build','-f','deploy/local-remote/Dockerfile','-t',tag,'.'],150000);image=true;
  // The traffic fixtures check that no other container changes, except those with this label.
  docker(['create','--name',tag,'--label','io.waitron.traffic-owner='+tag,'--network','none','--memory=768m','--cpus=1',tag,'node','--test','--test-reporter=tap','--test-timeout=45000',fixture]);container=true;
  docker(['cp','packages/remote-access/test',tag+':/app/test']);
  docker(["cp","deploy/one-host/haproxy.cfg",tag+":/app/front.cfg"]);
  const result=spawnSync('docker',['start','--attach',tag],{cwd:root,timeout:155000,maxBuffer:8*1024*1024,encoding:'utf8'});
  const output=result.stdout+result.stderr;for(const line of output.split('\n'))t.diagnostic(line);
  if(result.error)throw result.error;
  assert.equal(result.status,0,'the attack and the honest burst must pass');
  assert.match(output,/^# pass 15$/m);assert.match(output,/^# fail 0$/m);assert.match(output,/^# skipped 0$/m);
 }finally{
  try{if(container)docker(['rm','--force',tag]);}finally{if(image)docker(['image','rm',tag]);}
 }
});
