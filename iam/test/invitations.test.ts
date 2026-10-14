import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Db } from 'mongodb';
import { WorkspaceService } from '../src/workspaces';
const token = 'a'.repeat(43);
const fixture = (hasAccount = false) => {
  let consumed = false;
  const invitation = { _id: 'invite', email: 'guest@example.com', workspaceId: 'workspace', expiresAt: new Date(Date.now() + 60000), groupIds: ['group'], profiles: null };
  const db = { collection: (name: string) => ({
    findOne: async () => name === 'users' ? hasAccount ? { _id: 'guest' } : null : name === 'workspaces' ? { _id: 'workspace', name: 'Equipe', ownerId: 'owner' } : consumed ? null : invitation,
    findOneAndUpdate: async (query: { email: string }) => { if (consumed || query.email !== invitation.email) return null; consumed = true; return invitation; },
    updateOne: async () => ({ modifiedCount: 1 }),
  }) } as unknown as Db;
  return { service: new WorkspaceService(db), consumed: () => consumed };
};
test('invitation preview selects registration or login from the recipient account', async () => {
  for (const exists of [false, true]) {
    const { service } = fixture(exists);
    assert.equal((await service.previewInvitation(token)).hasAccount, exists);
    assert.equal((await service.previewInvitation(token)).email, 'guest@example.com');
  }
});
test('another signed-in email cannot consume the invitation', async () => {
  const { service, consumed } = fixture();
  await assert.rejects(service.accept({ id: 'other', email: 'other@example.com' }, token));
  assert.equal(consumed(), false);
  assert.equal((await service.accept({ id: 'guest', email: 'guest@example.com' }, token)).workspaceId, 'workspace');
  await assert.rejects(service.accept({ id: 'guest', email: 'guest@example.com' }, token));
});
test('missing invitation tokens cannot show or accept a workspace', async () => {
  const { service } = fixture();
  await assert.rejects(service.previewInvitation(''));
  await assert.rejects(service.accept({ id: 'guest', email: 'guest@example.com' }, ''));
});
