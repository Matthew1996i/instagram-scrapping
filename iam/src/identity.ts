import { createHash, randomBytes, randomInt, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';

export type User = { _id: string; email: string; name: string; passwordHash: string; createdAt: Date; credentialVersion?: number; firstName?: string; lastName?: string; phone?: string; avatarUrl?: string };
export type UserProfileUpdate = Partial<Pick<User, 'name' | 'firstName' | 'lastName' | 'phone' | 'avatarUrl' | 'passwordHash'>>;
export type Session = { _id: string; userId: string; expiresAt: Date; credentialVersion: number };
export interface IdentityStore {
  createUser(user: User): Promise<boolean>;
  userByEmail(email: string): Promise<User | null>;
  userById(id: string): Promise<User | null>;
  updateUser(id: string, updates: UserProfileUpdate, credentialVersion: number): Promise<boolean>;
  createSession(session: Session): Promise<void>;
  session(id: string): Promise<Session | null>;
  revoke(id: string): Promise<void>;
  consumeLimit(key: string, limit: number, now: number): Promise<boolean>;
  requestReset(userId: string, digest: string, expiresAt: Date): Promise<void>;
  resetPassword(digest: string, passwordHash: string, now: Date): Promise<boolean>;
}
export class IdentityError extends Error {
  constructor(public readonly status: number, message: string) { super(message); }
}
const derive = (password: string, salt: string): Promise<Buffer> => new Promise((resolve, reject) => {
  scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, key) => error ? reject(error) : resolve(key));
});
export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  return `scrypt:${salt}:${(await derive(password, salt)).toString('hex')}`;
}
export async function verifyPassword(password: string, encoded: string) {
  const [algorithm, salt, hash] = encoded.split(':');
  if (algorithm !== 'scrypt' || !/^[a-f0-9]{32}$/.test(salt) || !/^[a-f0-9]{128}$/.test(hash)) return false;
  return timingSafeEqual(await derive(password, salt), Buffer.from(hash, 'hex'));
}
export const tokenDigest = (token: string) => createHash('sha256').update(token).digest('hex');
export const publicUser = (user: User) => ({ id: user._id, email: user.email, name: user.name,
  firstName: user.firstName ?? user.name.trim().split(/\s+/)[0],
  lastName: user.lastName ?? user.name.trim().split(/\s+/).slice(1).join(' '), phone: user.phone ?? '', avatarUrl: user.avatarUrl });
export const sessionSeconds = 8 * 60 * 60;
export class IdentityService {
  private readonly dummyHash = hashPassword(randomBytes(32).toString('hex'));
  constructor(private readonly store: IdentityStore, private readonly now = Date.now,
    private readonly sendReset?: (email: string, token: string) => Promise<void>) {}
  private credentials(body: unknown) {
    const input = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {};
    const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
    const password = typeof input.password === 'string' ? input.password : '';
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      throw new IdentityError(400, 'Informe um e-mail válido.');
    if (!password.length) throw new IdentityError(400, 'Informe sua senha.');
    return { email, password, name: input.name };
  }
  async limit(ip: string, email?: string, maximum = 30) {
    const keys = [{ key: `ip:${ip}`, limit: maximum }, ...(email ? [{ key: `email:${email.toLowerCase().trim()}`, limit: 10 }] : [])];
    for (const item of keys) if (!await this.store.consumeLimit(tokenDigest(item.key), item.limit, this.now()))
      throw new IdentityError(429, 'Muitas tentativas. Aguarde alguns minutos.');
  }
  private async issue(user: User) {
    const token = randomBytes(32).toString('base64url'), expiresAt = new Date(this.now() + sessionSeconds * 1000);
    await this.store.createSession({ _id: tokenDigest(token), userId: user._id, expiresAt, credentialVersion: user.credentialVersion || 0 });
    return { token, expiresAt: expiresAt.toISOString(), user: publicUser(user) };
  }
  async register(body: unknown) {
    const { email, password, name } = this.credentials(body);
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) throw new IdentityError(400, 'Informe seu nome (até 100 caracteres).');
    const avatar = ['lynx', 'owl', 'fox', 'robot', 'astronaut'][randomInt(5)];
    const user: User = { _id: randomUUID(), email, name: name.trim(), passwordHash: await hashPassword(password), createdAt: new Date(this.now()), avatarUrl: `/avatars/${avatar}.webp` };
    if (!await this.store.createUser(user)) throw new IdentityError(409, 'Não foi possível criar a conta com esses dados.');
    return this.issue(user);
  }
  async login(body: unknown) {
    const { email, password } = this.credentials(body), user = await this.store.userByEmail(email);
    const valid = await verifyPassword(password, user?.passwordHash ?? await this.dummyHash);
    if (!user || !valid) throw new IdentityError(401, 'E-mail ou senha inválidos.');
    return this.issue(user);
  }
  private token(header?: string) {
    if (!header || !/^Bearer [A-Za-z0-9_-]{43}$/.test(header)) throw new IdentityError(401, 'Sessão inválida.');
    return header.slice(7);
  }
  async authenticate(header?: string) {
    const session = await this.store.session(tokenDigest(this.token(header)));
    if (!session || session.expiresAt.getTime() <= this.now()) throw new IdentityError(401, 'Sessão expirada.');
    const user = await this.store.userById(session.userId);
    if (!user || (user.credentialVersion || 0) !== session.credentialVersion) throw new IdentityError(401, 'Sessão inválida.');
    return publicUser(user);
  }
  async updateProfile(header: string | undefined, body: unknown) {
    const authenticated = await this.authenticate(header), user = await this.store.userById(authenticated.id);
    if (!user) throw new IdentityError(401, 'Sessão inválida.');
    const input = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {};
    if (!Object.keys(input).length || Object.keys(input).some(key => !['firstName', 'lastName', 'phone', 'avatarUrl', 'password', 'currentPassword'].includes(key)))
      throw new IdentityError(400, 'Informe apenas os dados de perfil que deseja atualizar.');
    for (const key of ['firstName', 'lastName', 'phone']) if (input[key] !== undefined && typeof input[key] !== 'string')
      throw new IdentityError(400, 'Dados de perfil inválidos.');
    const firstName = String(input.firstName ?? authenticated.firstName).trim(), lastName = String(input.lastName ?? authenticated.lastName).trim();
    const name = [firstName, lastName].filter(Boolean).join(' '), phone = String(input.phone ?? authenticated.phone).trim();
    if (!firstName || name.length > 100) throw new IdentityError(400, 'Informe seu nome (até 100 caracteres).');
    if (phone.length > 40) throw new IdentityError(400, 'O telefone deve ter até 40 caracteres.');
    if (input.avatarUrl !== undefined && (typeof input.avatarUrl !== 'string' || !/^\/avatars\/(lynx|owl|fox|robot|astronaut)\.webp$/.test(input.avatarUrl)))
      throw new IdentityError(400, 'Escolha um avatar disponível.');
    const updates: UserProfileUpdate = { name, firstName, lastName, phone, ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl as string } : {}) }, changingPassword = input.password !== undefined;
    if (changingPassword) {
      if (typeof input.password !== 'string' || !input.password.length) throw new IdentityError(400, 'Informe a nova senha.');
      if (typeof input.currentPassword !== 'string' || !input.currentPassword.length) throw new IdentityError(400, 'Informe sua senha atual.');
      if (!await verifyPassword(input.currentPassword, user.passwordHash)) throw new IdentityError(400, 'A senha atual está incorreta.');
      updates.passwordHash = await hashPassword(input.password);
    } else if (input.currentPassword !== undefined) throw new IdentityError(400, 'Informe a nova senha.');
    if (!await this.store.updateUser(user._id, updates, user.credentialVersion || 0)) throw new IdentityError(409, 'Sua conta mudou. Atualize a página e tente novamente.');
    const saved = await this.store.userById(user._id);
    if (!saved) throw new IdentityError(401, 'Sessão inválida.');
    return { message: 'Perfil atualizado.', ...(changingPassword ? await this.issue(saved) : { user: publicUser(saved) }) };
  }
  async logout(header?: string) { await this.store.revoke(tokenDigest(this.token(header))); }
  async forgotPassword(body: unknown) {
    if (!this.sendReset) throw new IdentityError(503, 'Recuperação de senha indisponível.');
    const email = body && typeof body === 'object' ? (body as Record<string, unknown>).email : undefined;
    if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))
      throw new IdentityError(400, 'Informe um e-mail válido.');
    const user = await this.store.userByEmail(email.trim().toLowerCase());
    if (user) {
      const token = randomBytes(32).toString('base64url');
      await this.store.requestReset(user._id, tokenDigest(token), new Date(this.now() + 30 * 60_000));
      try { await this.sendReset(user.email, token); }
      catch { console.error('IAM recovery email delivery failed'); }
    }
    return { message: 'E-mail de recuperação enviado. Verifique sua caixa de entrada.' };
  }
  async resetPassword(body: unknown) {
    const input = body && typeof body === 'object' ? body as Record<string, unknown> : {};
    if (typeof input.token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(input.token) || typeof input.password !== 'string' || input.password.length === 0)
      throw new IdentityError(400, 'Informe uma senha e um link válido.');
    if (!await this.store.resetPassword(tokenDigest(input.token), await hashPassword(input.password), new Date(this.now())))
      throw new IdentityError(400, 'Link inválido ou expirado. Solicite um novo link.');
    return { message: 'Senha atualizada. Entre com sua nova senha.' };
  }
}
