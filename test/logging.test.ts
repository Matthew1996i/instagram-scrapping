import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLogger, requestContext, saoPauloTimestamp } from '../src/logging';

test('log timestamps include the Sao Paulo offset without changing the instant', () => {
  const instant = new Date('2026-10-02T03:01:38.983Z');
  const formatted = saoPauloTimestamp(instant);
  assert.equal(formatted, '2026-10-02T00:01:38.983-03:00');
  assert.equal(new Date(formatted).getTime(), instant.getTime());
});

test('logs request correlation and outcomes while suppressing secrets and raw payloads', () => {
  const lines:string[]=[];
  const log=createLogger({write:value=>{lines.push(value);}},['private-pass','private-email']);
  requestContext.run({requestId:'req-test'},()=>log.info({event:'job_completed',jobId:'job-test',password:'secret',
    nested:{cookies:'auth-cookie',payload:{sessionid:'do-not-log'}},durationMs:12},'message private-pass private-email'));
  log.error({error:new Error('raw browser response with cookie=private-token')},'job_failed');
  const text=lines.join('');
  for(const value of ['private-pass','private-email','auth-cookie','do-not-log','private-token'])assert.ok(!text.includes(value));
  const first=JSON.parse(lines[0]);assert.equal(first.requestId,'req-test');assert.equal(first.jobId,'job-test');assert.equal(first.level,'info');
  assert.equal(JSON.parse(lines[1]).level,'error');
});
