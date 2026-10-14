// Creates and removes only uniquely named local test fixtures. Never contacts SMTP or Instagram.
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');
const { parse } = require('dotenv');
const { MongoClient } = require('mongodb');
const { IdentityService } = require('../dist/identity');
const { MongoIdentityStore } = require('../dist/mongo-store');

async function main() {
  const config = parse(readFileSync(resolve(__dirname, '../../.env')));
  const client = await new MongoClient(`mongodb://instagram:${encodeURIComponent(config.MONGO_PASSWORD)}@127.0.0.1:27017/?authSource=admin`, { serverSelectionTimeoutMS: 5000 }).connect();
  const iam = client.db('instagram_iam'), data = client.db('instagram');
  const fixture = randomUUID().replaceAll('-', '').slice(0, 12), names = [`iamqa_${fixture}_a`, `iamqa_${fixture}_b`];
  const users = [], key = config.API_KEY, tokens = [], workspaceIds = [];
  const request = async (base, path, method = 'GET', body, token, workspace) => {
    if (base === 3000 && method !== 'GET') {
      const pause = path === '/registered-profiles' && method === 'POST' && body?.enabled === false && names.includes(body.username);
      const remove = method === 'DELETE' && names.some(name => path === `/registered-profiles/${name}`);
      assert.ok(pause || remove, 'This IAM verification must never enable scraping or request an analysis.');
    }
    const response = await fetch(`http://127.0.0.1:${base}${path}`, { method, signal: AbortSignal.timeout(10_000),
      headers: { 'Content-Type': 'application/json', ...(workspace ? { 'x-workspace-id': workspace } : {}), ...(base === 3000 ? { 'x-api-key': key } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, data: await response.json() };
  };
  try {
    for (let index = 0; index < 2; index++) {
      const result = await request(3005, '/auth/register', 'POST', { email: `${names[index]}@example.test`, password: 'Local-verification-password1', name: 'Local IAM fixture' });
      assert.equal(result.status, 201); users.push(result.data.user.id); workspaceIds.push(result.data.user.id); tokens.push(result.data.token);
      const at = new Date().toISOString();
      await data.collection('registered_profiles').insertOne({ _id: `instagram:${names[index]}`, username: names[index],
        owner_id: users[index], source: 'instagram', enabled: false, subscription_managed: true,
        created_at: at, updated_at: at, next_run_at: at });
      await data.collection('profile_subscriptions').insertOne({ _id: `${users[index]}:instagram:${names[index]}`,
        workspace_id: users[index], owner_id: users[index], created_by: users[index], username: names[index],
        source: 'instagram', enabled: false, created_at: at, updated_at: at });
      await data.collection('posts').insertOne({ _id: names[index], shortcode: names[index], sourceKeys: [`profile:${names[index]}`], type: 'post' });
    }
    for (let index = 0; index < 2; index++) {
      const list = await request(3000, '/registered-profiles', 'GET', undefined, tokens[index]);
      assert.equal(list.status, 200); assert.deepEqual(list.data.map(profile => profile.username), [names[index]]);
      assert.equal((await request(3000, `/registered-profiles/${names[index]}`, 'GET', undefined, tokens[index])).status, 200);
      for (const path of [`/registered-profiles/${names[1-index]}`, `/profiles/${names[1-index]}/avatar`, `/stored/posts/${names[1-index]}`, `/images?post=${names[1-index]}`])
        assert.equal((await request(3000, path, 'GET', undefined, tokens[index])).status, 404);
      assert.equal((await request(3000, '/registered-profiles', 'POST', { username: names[1-index], enabled: false, owner_id: users[index] }, tokens[index])).status, 404);
      assert.equal((await request(3000, `/registered-profiles/${names[1-index]}`, 'DELETE', undefined, tokens[index])).status, 404);
      assert.equal((await request(3000, '/brand', 'GET', undefined, tokens[index])).data.brand, null);
    }
    assert.equal((await request(3000, '/registered-profiles')).status, 401);
    const { WorkspaceService } = require('../dist/workspaces');
    let invitationToken;
    const workspaceService = new WorkspaceService(iam, async (_email, token) => { invitationToken = token; });
    const owner = { id: users[0], name: 'Fixture', email: `${names[0]}@example.test` };
    assert.equal((await request(3005, '/workspaces', 'POST', { name: '   ' }, tokens[0])).status, 400);
    const created = await request(3005, '/workspaces', 'POST', { name: 'Equipe adicional' }, tokens[0]);
    assert.equal(created.status, 201); const extraId = created.data.workspaceId; workspaceIds.push(extraId);
    assert.equal((await request(3005, '/auth/me', 'GET', undefined, tokens[0], extraId)).data.workspace.ownerId, users[0]);
    assert.ok((await request(3005, '/workspaces', 'GET', undefined, tokens[0])).data.workspaces.some(w => w._id === extraId));
    assert.equal((await request(3005, '/auth/me', 'GET', undefined, tokens[1], extraId)).status, 403);
    assert.deepEqual((await request(3000, '/registered-profiles', 'GET', undefined, tokens[0], extraId)).data, []);
    await workspaceService.mutate(owner, extraId, 'roles', 'POST', undefined, { name: 'Sem permissões', permissions: [] });
    await workspaceService.mutate(owner, extraId, 'groups', 'POST', undefined, { name: 'Sem perfil de acesso', roleIds: [], profiles: null });
    await workspaceService.mutate(owner, extraId, 'invitations', 'POST', undefined, { email: `${names[1]}@example.test`, groupIds: [], profiles: null });
    assert.equal((await request(3005, '/workspace-invitations/accept', 'POST', { token: invitationToken }, tokens[1])).status, 200);
    assert.deepEqual((await request(3005, '/auth/me', 'GET', undefined, tokens[1], extraId)).data.workspace.grants, []);
    assert.equal((await request(3005, `/workspaces/${extraId}`, 'GET', undefined, tokens[1])).status, 403);
    const noAccess = await request(3000, '/registered-profiles', 'GET', undefined, tokens[1], extraId);
    assert.equal(noAccess.status, 200); assert.deepEqual(noAccess.data, []);
    const emptyRole = await iam.collection('workspace_roles').findOne({ workspaceId: extraId });
    const emptyGroup = await iam.collection('workspace_groups').findOne({ workspaceId: extraId });
    await workspaceService.mutate(owner, extraId, 'roles', 'PUT', emptyRole._id, { name: emptyRole.name, permissions: ['profiles:view'] });
    await workspaceService.mutate(owner, extraId, 'groups', 'PUT', emptyGroup._id, { name: emptyGroup.name, roleIds: [emptyRole._id], profiles: null });
    await workspaceService.mutate(owner, extraId, 'members', 'PUT', users[1], { groupIds: [emptyGroup._id], profiles: null });
    assert.deepEqual((await request(3005, '/auth/me', 'GET', undefined, tokens[1], extraId)).data.workspace.grants, [{ permissions: ['profiles:view'], profiles: null }]);
    assert.deepEqual((await request(3000, '/registered-profiles', 'GET', undefined, tokens[1], extraId)).data, []);

    assert.equal((await request(3005, `/workspaces/${extraId}`, 'PUT', { name: 'Não autorizado' }, tokens[1])).status, 403);
    assert.equal((await request(3005, `/workspaces/${extraId}`, 'PUT', { name: '   ' }, tokens[0])).status, 400);
    const renamed = await request(3005, `/workspaces/${extraId}`, 'PUT', { name: 'Equipe renomeada', ownerId: users[1] }, tokens[0]);
    assert.equal(renamed.status, 200); assert.equal(renamed.data.workspaceId, extraId);
    const afterRename = await request(3005, '/auth/me', 'GET', undefined, tokens[0], extraId);
    assert.equal(afterRename.data.workspace.name, 'Equipe renomeada'); assert.equal(afterRename.data.workspace.ownerId, users[0]);
    await workspaceService.mutate(owner, extraId, 'roles', 'PUT', emptyRole._id, { name: 'Editor do workspace', permissions: ['configuration:workspace:update'] });
    assert.equal((await request(3005, `/workspaces/${extraId}`, 'PUT', { name: 'Edição delegada' }, tokens[1])).status, 200);
    const legacyRoleId = randomUUID();
    await iam.collection('workspace_roles').insertOne({ _id: legacyRoleId, workspaceId: extraId, name: 'Migração', permissions: ['configuration:read', 'profiles:view'] });
    await workspaceService.initialize();
    const migrated = await iam.collection('workspace_roles').findOne({ _id: legacyRoleId });
    assert.deepEqual(new Set(migrated.permissions), new Set(['profiles:view', 'configuration:groups:read', 'configuration:access-profiles:read', 'configuration:users:read']));
    for (const operation of ['read', 'write', 'update', 'delete']) {
      await workspaceService.mutate(owner, extraId, 'roles', 'PUT', emptyRole._id, { name: 'Delegado', permissions: [`configuration:access-profiles:${operation}`] });
      const roleRead = await request(3005, `/workspaces/${extraId}/roles`, 'GET', undefined, tokens[1]);
      assert.equal(roleRead.status, operation === 'read' ? 200 : 403);
      if (operation === 'read') { assert.deepEqual(roleRead.data.members, []); assert.deepEqual(roleRead.data.groups, []); assert.deepEqual(roleRead.data.invitations, []); }
      assert.equal((await request(3005, `/workspaces/${extraId}/groups`, 'GET', undefined, tokens[1])).status, 403);
      assert.equal((await request(3005, `/workspaces/${extraId}/members`, 'GET', undefined, tokens[1])).status, 403);
      assert.equal((await request(3005, `/workspaces/${extraId}`, 'GET', undefined, tokens[1])).status, 403);
      assert.equal((await request(3005, `/workspaces/${extraId}/roles`, 'POST', { name: 'Novo', permissions: [] }, tokens[1])).status, operation === 'write' ? 200 : 403);
      const targetId = randomUUID();
      await iam.collection('workspace_roles').insertOne({ _id: targetId, workspaceId: extraId, name: 'Alvo', permissions: [] });
      assert.equal((await request(3005, `/workspaces/${extraId}/roles/${targetId}`, 'PUT', { name: 'Editado', permissions: [] }, tokens[1])).status, operation === 'update' ? 200 : 403);
      assert.equal((await request(3005, `/workspaces/${extraId}/roles/${targetId}`, 'DELETE', undefined, tokens[1])).status, operation === 'delete' ? 200 : 403);
      assert.equal((await request(3005, `/workspaces/${extraId}/roles`, 'POST', { name: 'Escalação', permissions: ['configuration:access-profiles:delete'] }, tokens[1])).status, 403);
      assert.equal((await request(3005, `/workspaces/${extraId}/roles/${emptyRole._id}`, 'POST', { name: 'Bypass', permissions: [] }, tokens[1])).status, 400);
    }
    const roleResponse = await request(3005, `/workspaces/${users[0]}/roles`, 'POST', { name: 'Leitor', permissions: ['profiles:view'] }, tokens[0]);
    assert.equal(roleResponse.status, 200);
    const role = await iam.collection('workspace_roles').findOne({ workspaceId: users[0] });
    assert.equal((await request(3005, `/workspaces/${users[0]}/groups`, 'POST', { name: 'Equipe', roleIds: [role._id], profiles: [names[0]] }, tokens[0])).status, 200);
    const group = await iam.collection('workspace_groups').findOne({ workspaceId: users[0] });
    await workspaceService.mutate(owner, users[0], 'invitations', 'POST', undefined, { email: `${names[1]}@example.test`, groupIds: [group._id], profiles: null });
    assert.equal((await request(3005, '/workspace-invitations/accept', 'POST', { token: invitationToken }, tokens[0])).status, 400);
    assert.equal((await request(3005, '/workspace-invitations/accept', 'POST', { token: invitationToken }, tokens[1])).status, 200);
    assert.equal((await request(3005, '/workspace-invitations/accept', 'POST', { token: invitationToken }, tokens[1])).status, 400);
    const shared = await request(3000, '/registered-profiles', 'GET', undefined, tokens[1], users[0]);
    assert.equal(shared.status, 200); assert.deepEqual(shared.data.map(p => p.username), [names[0]]);
    assert.equal((await request(3000, `/registered-profiles/${names[0]}`, 'DELETE', undefined, tokens[1], users[0])).status, 404);
    assert.equal((await request(3005, `/workspaces/${users[0]}`, 'GET', undefined, tokens[1])).status, 403);
    assert.equal((await request(3005, `/workspaces/${users[0]}/members/${users[1]}`, 'PUT', { groupIds: [group._id], profiles: [] }, tokens[0])).status, 200);
    assert.deepEqual((await request(3000, '/registered-profiles', 'GET', undefined, tokens[1], users[0])).data, []);
    assert.equal((await request(3005, `/workspaces/${users[0]}/members/${users[1]}`, 'DELETE', {}, tokens[0])).status, 200);
    assert.equal((await request(3000, '/registered-profiles', 'GET', undefined, tokens[1], users[0])).status, 403);
    let resetToken;
    const store = new MongoIdentityStore(iam), service = new IdentityService(store, Date.now, async (_email, token) => { resetToken = token; });
    await service.forgotPassword({ email: `${names[0]}@example.test` });
    assert.equal((await request(3005, '/auth/reset-password', 'POST', { token: resetToken, password: 'Local-updated-password2' })).status, 200);
    assert.equal((await request(3005, '/auth/me', 'GET', undefined, tokens[0])).status, 401);
    assert.equal((await request(3005, '/auth/reset-password', 'POST', { token: resetToken, password: 'Local-updated-password2' })).status, 400);
    assert.equal((await request(3005, '/auth/login', 'POST', { email: `${names[0]}@example.test`, password: 'Local-updated-password2' })).status, 200);
    const ownerSession = await request(3005, '/auth/login', 'POST', { email: `${names[0]}@example.test`, password: 'Local-updated-password2' });
    const ownerToken = ownerSession.data.token;
    assert.equal((await request(3005, `/workspaces/${extraId}`, 'DELETE', { confirmationName: 'Nome incorreto' }, ownerToken)).status, 400);
    const deleteTarget = await iam.collection('workspaces').findOne({ _id: extraId });
    assert.equal((await request(3005, `/workspaces/${extraId}`, 'DELETE', { confirmationName: deleteTarget.name }, tokens[1])).status, 403);
    assert.equal((await request(3005, `/workspaces/${users[0]}`, 'DELETE', { confirmationName: 'Workspace de Fixture' }, ownerToken)).status, 400);
    assert.equal((await request(3005, `/workspaces/${extraId}`, 'DELETE', { confirmationName: deleteTarget.name }, ownerToken)).status, 200);
    assert.ok(!(await request(3005, '/workspaces', 'GET', undefined, ownerToken)).data.workspaces.some(workspace => workspace._id === extraId));
    assert.ok(!(await request(3005, '/workspaces', 'GET', undefined, tokens[1])).data.workspaces.some(workspace => workspace._id === extraId));
    assert.equal((await request(3005, '/auth/me', 'GET', undefined, ownerToken, extraId)).status, 403);
    assert.equal((await request(3005, `/workspaces/${extraId}`, 'PUT', { name: 'Reabrir' }, ownerToken)).status, 403);
    await request(3005, '/auth/logout', 'POST', undefined, tokens[1]);
    assert.equal((await request(3005, '/auth/me', 'GET', undefined, tokens[1])).status, 401);
    for (const name of ['profile_events', 'scraping_events'])
      assert.equal(await data.collection(name).countDocuments({ username: { $in: names } }), 0, `${name} must remain empty for these fixtures`);
    assert.equal(await data.collection('jobs').countDocuments({ $or: [{ account: { $in: names } }, { target: { $in: names } }] }), 0);
    console.log('PASS: HTTP registration, two-account subscription isolation, direct URLs, ownership spoofing, workspace invitations, RBAC restrictions, revocation, password reset and logout against local MongoDB; no scraping events or jobs created.');
  } finally {
    if (users.length) {
      await iam.collection('sessions').deleteMany({ userId: { $in: users } });
      for (const name of ['workspace_roles', 'workspace_groups', 'workspace_members', 'workspace_invitations']) await iam.collection(name).deleteMany({ workspaceId: { $in: workspaceIds } });
      await iam.collection('workspaces').deleteMany({ _id: { $in: workspaceIds } });
      await iam.collection('users').deleteMany({ _id: { $in: users } });
    }
    await data.collection('registered_profiles').deleteMany({ _id: { $in: names.map(name => `instagram:${name}`) } });
    await data.collection('profile_subscriptions').deleteMany({ username: { $in: names }, workspace_id: { $in: workspaceIds } });
    await data.collection('profile_lifecycle_locks').deleteMany({ _id: { $in: names } });
    await data.collection('deleted_workspace_subscriptions').deleteMany({ _id: { $in: workspaceIds } });
    await data.collection('profile_subscription_repairs').deleteMany({ $or: [{ username: { $in: names } }, { _id: { $in: names } }] });
    await data.collection('monitors').deleteMany({ _id: { $in: names.map(name => `profile:${name}`) } });
    for (const name of ['profile_events', 'scraping_events']) await data.collection(name).deleteMany({ username: { $in: names } });
    await data.collection('jobs').deleteMany({ $or: [{ account: { $in: names } }, { target: { $in: names } }] });
    await data.collection('posts').deleteMany({ _id: { $in: names } });
    await client.close();
  }
}
main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
