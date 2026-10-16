import test from 'node:test';
import assert from 'node:assert/strict';
import type { Db } from 'mongodb';
import { cachedProfilePhoto } from '../src/cached-profile-photo';
test('returns only unexpired saved photos, even before Mongo TTL deletes expired rows', async () => {
  for (const expiresAt of [new Date(1001), new Date(1000), new Date(999), undefined]) {
    const database = { collection: () => ({ findOne: async (filter: unknown) => {
      assert.deepEqual(filter, { _id: 'preview:workspace:mine', expiresAt: { $gt: new Date(1000) } });
      return { body: Buffer.from('RIFF0000WEBPthumbnail'), expiresAt };
    } }) } as unknown as Db;
    assert.equal(!!await cachedProfilePhoto(database, 'workspace', 'mine', 1000), !!expiresAt && expiresAt.getTime() > 1000);
  }
});
