import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RegistrationsController } from '../src/registrations.controller';
import type { IdentityRequest } from '../src/identity.guard';
test('correcting a handle preserves the registration and historical identifiers', async () => {
  const previous = process.env.API_KEY, readOnly = process.env.API_READ_ONLY;
  process.env.API_KEY = 'test-only'; process.env.API_READ_ONLY = 'false';
  let write: any;
  const subscriptions = { correctUsername: async (workspace: unknown, username: string, handle: string) => {
    write = { workspace, username, handle };
    return { username, instagram_username: handle };
  } };
  const controller = new RegistrationsController({} as never, subscriptions as never);
  const request = { identity: { id: 'test-owner', workspace: { id: 'test-owner', ownerId: 'test-owner', name: 'Test', grants: [] } } } as IdentityRequest;
  try {
    const result = await controller.correctUsername(request, 'old.name', { username: '@New.name' }, 'test-only');
    assert.deepEqual(result, { username: 'old.name', instagram_username: 'new.name' });
    assert.deepEqual(write, { workspace: request.identity.workspace, username: 'old.name', handle: 'new.name' });
    await assert.rejects(controller.correctUsername(request, 'old.name', { username: 'invalid user' }, 'test-only'));
    await assert.rejects(controller.correctUsername(request, 'old.name', { username: 'new.name' }, 'wrong-key'));
  } finally { if (previous === undefined) delete process.env.API_KEY; else process.env.API_KEY = previous; if (readOnly === undefined) delete process.env.API_READ_ONLY; else process.env.API_READ_ONLY = readOnly; }
});
