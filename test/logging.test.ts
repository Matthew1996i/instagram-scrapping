import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLogger, requestContext } from '../src/logging';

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
