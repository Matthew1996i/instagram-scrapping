import test from 'node:test';
import assert from 'node:assert/strict';
import { IdentityError, IdentityService, tokenDigest, type IdentityStore, type Session, type User, type UserProfileUpdate } from '../src/identity';

class MemoryStore implements IdentityStore {
  users = new Map<string, User>(); sessions = new Map<string, Session>(); limits = new Map<string, number>();
  resets = new Map<string, { digest: string; expiresAt: Date }>();
  async createUser(user: User) { if ([...this.users.values()].some(item => item.email === user.email)) return false; this.users.set(user._id, user); return true; }
  async userByEmail(email: string) { return [...this.users.values()].find(user => user.email === email) || null; }
  async userById(id: string) { return this.users.get(id) || null; }
  async updateUser(id: string, updates: UserProfileUpdate, version: number) {
    const user = this.users.get(id); if (!user || (user.credentialVersion || 0) !== version) return false;
    Object.assign(user, updates); if (updates.passwordHash) { user.credentialVersion = version + 1; this.resets.delete(id); } return true;
  }
  async createSession(session: Session) { this.sessions.set(session._id, session); }
  async session(id: string) { return this.sessions.get(id) || null; }
  async revoke(id: string) { this.sessions.delete(id); }
  async consumeLimit(key: string, maximum: number, now: number) { const bucket = `${key}:${Math.floor(now / 600_000)}`, count = (this.limits.get(bucket) || 0) + 1; this.limits.set(bucket, count); return count <= maximum; }
  async requestReset(userId: string, digest: string, expiresAt: Date) { this.resets.set(userId, { digest, expiresAt }); }
  async resetPassword(digest: string, passwordHash: string, now: Date) {
    for (const [id, reset] of this.resets) if (reset.digest === digest && reset.expiresAt > now) {
      const user = this.users.get(id)!; user.passwordHash = passwordHash; user.credentialVersion = (user.credentialVersion || 0) + 1; this.resets.delete(id); return true;
    }
    return false;
  }
}
const input = { name: 'Pessoa de teste', email: 'user@example.test', password: 'A-strong-test-password1' };
const rejectsStatus = (status: number) => (error: unknown) => error instanceof IdentityError && error.status === status;
test('account avatar persists across sessions and rejects arbitrary external images', async () => {
  const service = new IdentityService(new MemoryStore()), session = await service.register(input);
  await service.updateProfile(`Bearer ${session.token}`, { avatarUrl: '/avatars/lynx.webp' });
  assert.equal((await service.login(input)).user.avatarUrl, '/avatars/lynx.webp');
  await assert.rejects(service.updateProfile(`Bearer ${session.token}`, { avatarUrl: 'https://example.test/avatar.png' }), rejectsStatus(400));
  assert.equal((await service.authenticate(`Bearer ${session.token}`)).avatarUrl, '/avatars/lynx.webp');
});
test('register/login normalize email, hash credentials, and never expose password hashes', async () => {
  const store = new MemoryStore(), service = new IdentityService(store);
  const session = await service.register({ ...input, email: ' USER@EXAMPLE.TEST ' });
  assert.equal(session.user.email, input.email);
  assert.match(session.user.avatarUrl || '', /^\/avatars\/(lynx|owl|fox|robot|astronaut)\.webp$/);
  assert.equal('passwordHash' in session.user, false);
  const user = [...store.users.values()][0]; assert.notEqual(user.passwordHash, input.password);
  assert.equal(store.sessions.has(session.token), false); assert.ok(store.sessions.has(tokenDigest(session.token)));
  assert.equal((await service.authenticate(`Bearer ${session.token}`)).id, session.user.id);
  assert.equal((await service.login(input)).user.id, session.user.id);
  await assert.rejects(service.register(input), rejectsStatus(409));
  await assert.rejects(service.login({ ...input, password: 'wrong-long-password' }), rejectsStatus(401));
  await assert.rejects(service.login({ ...input, email: 'missing@example.test' }), rejectsStatus(401));
});
test('sessions expire and logout immediately revokes the token', async () => {
  let now = 0; const service = new IdentityService(new MemoryStore(), () => now);
  const session = await service.register(input);
  await service.logout(`Bearer ${session.token}`);
  await assert.rejects(service.authenticate(`Bearer ${session.token}`), rejectsStatus(401));
  const login = await service.login(input); now = 8 * 60 * 60 * 1000;
  await assert.rejects(service.authenticate(`Bearer ${login.token}`), rejectsStatus(401));
  await assert.rejects(service.authenticate('Bearer bad'), rejectsStatus(401));
});
test('rate limits persist across service instances and reset in the next window', async () => {
  let now = 0; const store = new MemoryStore(), first = new IdentityService(store, () => now), second = new IdentityService(store, () => now);
  for (let index = 0; index < 30; index++) await first.limit('ip');
  await assert.rejects(second.limit('ip'), rejectsStatus(429));
  await second.limit('another-ip'); now = 600_000; await second.limit('ip');
});
test('reset link is single-use, expiring, replaces prior links and revokes all existing sessions', async () => {
  let now = 0, token = ''; const store = new MemoryStore();
  const service = new IdentityService(store, () => now, async (_email, value) => { token = value; });
  const session = await service.register(input), otherSession = await service.login(input);
  const unknown = await service.forgotPassword({ email: 'missing@example.test' });
  assert.equal(token, ''); const known = await service.forgotPassword({ email: input.email }); assert.deepEqual(known, unknown);
  const oldToken = token; await service.forgotPassword({ email: input.email });
  await assert.rejects(service.resetPassword({ token: oldToken, password: 'New-test-password2' }), rejectsStatus(400));
  const validToken = token; await service.resetPassword({ token: validToken, password: 'New-test-password2' });
  await assert.rejects(service.resetPassword({ token: validToken, password: 'New-test-password2' }), rejectsStatus(400));
  await assert.rejects(service.authenticate(`Bearer ${session.token}`), rejectsStatus(401));
  await assert.rejects(service.authenticate(`Bearer ${otherSession.token}`), rejectsStatus(401));
  await assert.rejects(service.login(input), rejectsStatus(401));
  assert.equal((await service.login({ ...input, password: 'New-test-password2' })).user.id, session.user.id);
  await service.forgotPassword({ email: input.email }); now = 30 * 60_000;
  await assert.rejects(service.resetPassword({ token, password: 'Other-test-password3' }), rejectsStatus(400));
});
test('invalid registrations and unavailable mail configuration are explicit errors', async () => {
  const service = new IdentityService(new MemoryStore());
  for (const value of [null, [], { ...input, name: '' }, { ...input, password: '' }, { ...input, email: 'invalid' }])
    await assert.rejects(service.register(value), rejectsStatus(400));
  await assert.rejects(service.forgotPassword({ email: input.email }), rejectsStatus(503));
});

test('simple passwords work in registration, login and password reset', async () => {
  const store = new MemoryStore(); let token = '';
  const service = new IdentityService(store, Date.now, async (_email, value) => { token = value; });
  const session = await service.register({ ...input, password: 'a' });
  assert.equal((await service.login({ ...input, password: 'a' })).user.id, session.user.id);
  await service.forgotPassword({ email: input.email });
  await service.resetPassword({ token, password: '123' });
  assert.equal((await service.login({ ...input, password: '123' })).user.id, session.user.id);
  await assert.rejects(service.login({ ...input, password: 'a' }), rejectsStatus(401));
});

test('profile updates preserve email, accept an optional phone and expose separate names', async () => {
  const service = new IdentityService(new MemoryStore()), session = await service.register(input), header = `Bearer ${session.token}`;
  const changed = await service.updateProfile(header, { firstName: 'Ana', lastName: 'Silva', phone: '+55 (11) 99999-9999' });
  assert.equal(changed.user.name, 'Ana Silva'); assert.equal(changed.user.phone, '+55 (11) 99999-9999'); assert.equal(changed.user.email, input.email);
  assert.equal((await service.updateProfile(header, { phone: '' })).user.phone, '');
  await assert.rejects(service.updateProfile(header, { email: 'other@example.test' }), rejectsStatus(400));
  await assert.rejects(service.updateProfile(header, { firstName: '' }), rejectsStatus(400));
  assert.equal('passwordHash' in changed.user, false);
});
test('changing a password requires the current password and revokes prior sessions and recovery links', async () => {
  const store = new MemoryStore(), service = new IdentityService(store, Date.now, async () => {}), session = await service.register(input);
  const second = await service.login(input), header = `Bearer ${session.token}`;
  await service.forgotPassword({ email: input.email });
  await assert.rejects(service.updateProfile(header, { password: 'a' }), rejectsStatus(400));
  await assert.rejects(service.updateProfile(header, { password: 'a', currentPassword: 'wrong' }), rejectsStatus(400));
  const updated = await service.updateProfile(header, { password: 'a', currentPassword: input.password });
  assert.ok('token' in updated);
  await assert.rejects(service.authenticate(header), rejectsStatus(401));
  await assert.rejects(service.authenticate(`Bearer ${second.token}`), rejectsStatus(401));
  assert.equal((await service.authenticate(`Bearer ${'token' in updated ? updated.token : ''}`)).id, session.user.id);
  assert.equal((await service.login({ ...input, password: 'a' })).user.id, session.user.id);
  assert.equal(store.resets.size, 0);
});
