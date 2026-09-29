import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright';
import { bindPacing, CollectionPacer, pace, retryAfterMs } from '../src/collection-pacing';
import { instagramJson } from '../src/instagram-content';
import { AuthFailure } from '../src/auth-errors';

test('navigation, pagination and parallel requests share one minimum interval', async () => {
  let now=0; const starts:number[]=[];
  const pacer=new CollectionPacer(10000,()=>now,async ms=>{await new Promise<void>(resolve=>setImmediate(resolve));now+=ms;});
  const page={} as Page;
  bindPacing(page,()=>pacer.wait());
  await Promise.all([1,2,3,4].map(async()=>{await pace(page);starts.push(now);}));
  assert.deepEqual(starts,[0,10000,20000,30000]);
});

test('a restriction observed during a wait stops the next request',async()=>{
  let now=0;let blocked=false;
  const pacer=new CollectionPacer(10000,()=>now,async ms=>{now+=ms;blocked=true;});
  await pacer.wait();
  await assert.rejects(pacer.wait(()=>{if(blocked)throw new Error('cooldown');}),/cooldown/);
});

test('Retry-After supports delta seconds, dates and invalid headers',()=>{
  assert.equal(retryAfterMs('120',0),120000);
  assert.equal(retryAfterMs('Thu, 01 Jan 1970 00:02:00 GMT',0),120000);
  assert.equal(retryAfterMs('invalid',0),0);
  assert.equal(retryAfterMs(undefined,0),0);
  assert.equal(retryAfterMs('-1',0),0);
});

test('429, forbidden and feedback_required stop collection instead of probing more pages',async()=>{
  for(const result of [{status:429,data:null,retryAfter:'7200'},{status:403,data:null},{status:200,data:{message:'feedback_required'}}]) {
    let requests=0;
    const page={evaluate:async()=>{requests++;return result;}} as unknown as Page;
    await assert.rejects(instagramJson(page,'/api/v1/media/1/comments/','test'),e=>e instanceof AuthFailure&&e.code==='instagram_rate_limited');
    assert.equal(requests,1);
  }
});
