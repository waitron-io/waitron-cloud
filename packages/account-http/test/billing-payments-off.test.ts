import assert from 'node:assert/strict';
import {test} from 'node:test';
import {owner,app,request,provider} from './billing-route-fixture.ts';

test('Start is unavailable with payment methods off even for a listed trial owner',async()=>{
 const f=await owner(),p=provider(),target=app(f,p,false),body={venueId:f.venueId};
 assert.equal((await request(target,f.session,'/api/account/billing/start-trial',body)).status,200);
 assert.equal((await request(target,f.session,'/api/account/billing/start',body)).status,503);
 assert.equal(p.calls.length,0);
});
