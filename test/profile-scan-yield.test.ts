import assert from 'node:assert/strict';
import { test } from 'node:test';
import { InstagramService } from '../src/instagram.service';

test('profile discovery releases the account session when a metric reading is due', async () => {
  const service = new InstagramService({} as any);
  let scrolls = 0;
  let waits = 0;
  const page = {
    evaluate: async () => { scrolls++; },
    waitForTimeout: async () => { waits++; },
    waitForEvent: async () => undefined,
  };

  const yielded = await (service as any).scrollForMore(page, () => scrolls, 100, [],
    undefined, 50, () => scrolls >= 2);

  assert.equal(yielded, true);
  assert.equal(scrolls, 2);
  assert.equal(waits, 0);
});
