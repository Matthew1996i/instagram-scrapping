import test from 'node:test';
import assert from 'node:assert/strict';
import { configurationAllowed, configurationPermission, allowed, visibleProfiles, intersectProfiles, type WorkspaceAccess } from '../src/workspace-policy';
const access: WorkspaceAccess = { id: 'w', name: 'Teste', ownerId: 'owner', grants: [
  { permissions: ['profiles:view'], profiles: ['alpha'] }, { permissions: ['profiles:delete'], profiles: ['beta'] },
] };
test('permissions and profile scopes cannot cross grants', () => {
  assert.equal(allowed(access, 'profiles:view', 'alpha'), true);
  assert.equal(allowed(access, 'profiles:view', 'beta'), false);
  assert.equal(allowed(access, 'profiles:delete', 'alpha'), false);
  assert.deepEqual(visibleProfiles(access, 'profiles:view'), ['alpha']);
  assert.deepEqual(visibleProfiles(access, 'configuration:groups:read'), []);
});
test('person restrictions intersect group scopes without widening access', () => {
  assert.deepEqual(intersectProfiles(['alpha', 'beta'], ['beta', 'gamma']), ['beta']);
  assert.deepEqual(intersectProfiles(null, ['alpha']), ['alpha']);
  assert.deepEqual(intersectProfiles(['alpha'], null), ['alpha']);
  assert.deepEqual(intersectProfiles(['alpha'], []), []);
  assert.equal(intersectProfiles(null, null), null);
});


test('configuration CRUD permissions are isolated by action, category and profile scope', () => {
  for (const resource of ['roles', 'groups', 'members', 'invitations']) for (const method of ['GET', 'POST', 'PUT', 'DELETE']) {
    const permission = configurationPermission(method, resource)!;
    const restricted: WorkspaceAccess = { ...access, grants: [{ permissions: [permission], profiles: null }] };
    for (const other of ['GET', 'POST', 'PUT', 'DELETE']) assert.equal(configurationAllowed(restricted, other, resource), other === method);
    assert.equal(configurationAllowed({ ...restricted, grants: [{ permissions: [permission], profiles: ['alpha'] }] }, method, resource), false);
    assert.equal(configurationAllowed(restricted, method, resource === 'groups' ? 'roles' : 'groups'), false);
  }
  assert.equal(configurationAllowed(access, 'PATCH', 'groups'), false);
});
