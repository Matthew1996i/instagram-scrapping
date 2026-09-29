import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException } from '@nestjs/common';
import { positiveInteger, validateShortcode, validateUsername } from '../src/config';

test('validates profile names and shortcodes before constructing Instagram URLs', () => {
  assert.equal(validateUsername('nasa'), 'nasa');
  assert.equal(validateShortcode('C_abc-123'), 'C_abc-123');
  assert.throws(() => validateUsername('someone/../../admin'), BadRequestException);
  assert.throws(() => validateUsername('a'.repeat(31)), BadRequestException);
  assert.throws(() => validateShortcode('a?next=evil.example'), BadRequestException);
});

test('accepts only positive integer settings', () => {
  assert.equal(positiveInteger(undefined, 3600, 'interval'), 3600);
  assert.equal(positiveInteger('60', 3600, 'interval'), 60);
  assert.throws(() => positiveInteger('0', 3600, 'interval'));
  assert.throws(() => positiveInteger('1.5', 3600, 'interval'));
});
