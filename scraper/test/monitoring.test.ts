import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monitoringInput } from '../src/monitoring.service';

test('validates persistent monitors without turning missing data into valid inputs', () => {
  assert.equal(monitoringInput({username:'Creator',intervalSeconds:60,limit:5}).username,'creator');
  assert.equal(monitoringInput({term:'  Produto Novo  '},true).normalized,'produto novo');
  assert.throws(()=>monitoringInput({username:'../login'}));
  assert.throws(()=>monitoringInput({enabled:'false'}));
  assert.throws(()=>monitoringInput({username:'creator',intervalSeconds:1}));
  assert.throws(()=>monitoringInput({term:''},true));
  assert.equal(monitoringInput({term:'#Blefaroplastia'},true).kind,'hashtag');
  assert.equal(monitoringInput({term:'Design',kind:'hashtag'},true).term,'#design');
  assert.throws(()=>monitoringInput({term:'#duas palavras'},true));
});
