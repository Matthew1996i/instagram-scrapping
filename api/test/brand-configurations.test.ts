import test from 'node:test';
import assert from 'node:assert/strict';
import { BrandController } from '../src/brand.controller';
import type { IdentityRequest } from '../src/identity.guard';

type Row = Record<string, any>;
function store() {
  const rows = new Map<string, Row[]>();
  const matches = (row: Row, filter: Row): boolean => Object.entries(filter).every(([key, value]) => {
    if (value && typeof value === 'object') {
      if ('$exists' in value) return (row[key] !== undefined) === value.$exists;
      if ('$in' in value) return value.$in.includes(row[key]);
      if ('$regex' in value) return new RegExp(value.$regex).test(row[key]);
    }
    return row[key] === value;
  });
  const collection = (name: string) => {
    if (!rows.has(name)) rows.set(name, []);
    const data = rows.get(name)!;
    return {
      findOne: async (filter: Row) => structuredClone(data.find(row => matches(row, filter)) || null),
      find: (filter: Row) => { const cursor = { sort: () => cursor, toArray: async () => structuredClone(data.filter(row => matches(row, filter))) }; return cursor; },
      updateOne: async (filter: Row, update: Row, options?: Row) => {
        let row = data.find(row => matches(row, filter));
        if (!row && options?.upsert) { row = { ...filter, ...update.$setOnInsert }; data.push(row); }
        if (row) Object.assign(row, update.$set);
        return { matchedCount: row ? 1 : 0 };
      },
      replaceOne: async (filter: Row, replacement: Row, options?: Row) => {
        const index = data.findIndex(row => matches(row, filter));
        if (index >= 0) data[index] = { ...filter, ...structuredClone(replacement) };
        else if (options?.upsert) data.push({ ...filter, ...structuredClone(replacement) });
        return { matchedCount: index >= 0 ? 1 : 0 };
      },
      deleteOne: async (filter: Row) => { const index = data.findIndex(row => matches(row, filter)); if (index >= 0) data.splice(index, 1); return { deletedCount: index >= 0 ? 1 : 0 }; },
      updateMany: async (filter: Row, update: Row) => { for (const row of data.filter(row => matches(row, filter))) Object.assign(row, update.$set); },
    };
  };
  return { rows, collection };
}
function fixture() {
  const db = store();
  const reader = { collection: (name: string) => ({ find: () => ({ toArray: async () => name === 'profile_subscriptions' ? [{ username: 'one' }, { username: 'two' }] : [] }) }),
    models: { subscriptions: { countDocuments: async (filter: Row) => filter.username.$in.filter((username: string) => ['one', 'two'].includes(username)).length } } };
  const guard = { requireProfile: async (_identity: unknown, username: string) => { if (!['one', 'two'].includes(username)) throw new Error('Forbidden profile'); } };
  const controller = new BrandController({ database: db } as any, reader as any, {} as any, guard as any);
  const request = (userId = 'user-a', workspaceId = 'workspace-a') => ({ identity: { id: userId, workspace: { id: workspaceId, grants: [{ permissions: ['profiles:view'], profiles: null }] } } }) as IdentityRequest;
  return { db, controller, request };
}
test('saved configurations persist, switch independently per user, and delete only configuration data', async () => {
  const oldKey = process.env.API_KEY; process.env.API_KEY = 'test';
  try {
    const { db, controller, request } = fixture();
    const first = await controller.createConfiguration(request(), { name: 'First', usernames: ['one'] }, 'test');
    const second = await controller.createConfiguration(request(), { name: 'Second', usernames: ['two'] }, 'test');
    assert.notEqual(first.configurationId, second.configurationId);
    assert.equal((await controller.configurations(request(), 'test')).length, 2);
    await controller.activateConfiguration(request('user-b'), first.configurationId!, 'test');
    assert.equal((await controller.configuration(request(), 'test')).brand?.name, 'Second');
    assert.equal((await controller.configuration(request('user-b'), 'test')).brand?.name, 'First');
    await controller.updateConfiguration(request(), first.configurationId!, { name: 'First edited', usernames: ['one', 'two'] }, 'test');
    assert.equal((await controller.configuration(request(), 'test')).brand?.name, 'Second');
    assert.equal((await controller.configuration(request('user-b'), 'test')).brand?.name, 'First edited');
    await assert.rejects(controller.updateConfiguration(request('foreign', 'workspace-b'), first.configurationId!, { name: 'Foreign edit', usernames: ['one'] }, 'test'));
    await controller.save(request(), { name: 'Renamed', usernames: ['one', 'two'] }, 'test');
    assert.equal((await controller.configurations(request(), 'test')).find(item => item._id === second.configurationId)?.name, 'Renamed');
    await assert.rejects(controller.activateConfiguration(request('foreign', 'workspace-b'), first.configurationId!, 'test'));
    await assert.rejects(controller.deleteConfiguration(request('foreign', 'workspace-b'), first.configurationId!, 'test'));
    await controller.deleteConfiguration(request(), first.configurationId!, 'test');
    assert.equal((await controller.configuration(request('user-b'), 'test')).brand, null);
    assert.equal((await controller.configuration(request(), 'test')).brand?.name, 'Renamed');
    assert.equal((await controller.configurations(request(), 'test')).length, 1);
    assert.equal(db.rows.has('profile_subscriptions'), false);
    await assert.rejects(controller.createConfiguration(request(), { name: 'Invalid', usernames: ['foreign'] }, 'test'));
    assert.equal((await controller.configurations(request(), 'test')).length, 1);
  } finally { process.env.API_KEY = oldKey; }
});
test('the existing brand configuration is preserved when another configuration is created', async () => {
  const oldKey = process.env.API_KEY; process.env.API_KEY = 'test';
  try {
    const { db, controller, request } = fixture();
    db.rows.set('brand_workspaces', [{ _id: 'brand:workspace-a', name: 'Original', usernames: ['one'], updatedAt: '2026-10-14' }]);
    assert.equal((await controller.configurations(request(), 'test'))[0]._id, 'workspace-a:legacy');
    await controller.createConfiguration(request(), { name: 'New', usernames: ['two'] }, 'test');
    const saved = await controller.configurations(request('user-b'), 'test');
    assert.equal(saved.length, 2);
    assert.equal(saved.filter(item => item.name === 'Original').length, 1);
    await controller.activateConfiguration(request(), 'workspace-a:legacy', 'test');
    assert.equal((await controller.configuration(request(), 'test')).brand?.name, 'Original');
  } finally { process.env.API_KEY = oldKey; }
});
