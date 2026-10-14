import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';

export type User = { _id: string; email: string; name: string; passwordHash: string; createdAt: Date; credentialVersion?: number };
export type Session = { _id: string; userId: string; expiresAt: Date; credentialVersion: number };
export interface IdentityStore {
  createUser(user: User): Promise<boolean>;
  userByEmail(email: string): Promise<User | null>;
  userById(id: string): Promise<User | null>;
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
export const publicUser = (user: User) => ({ id: user._id, email: user.email, name: user.name });
export const sessionSeconds = 8 * 60 * 60;
export function requireNewPassword(password: string) {
  if (!/\p{Lu}/u.test(password) || !/\p{Ll}/u.test(password) || !/\p{Nd}/u.test(password) || !/[^\p{L}\p{N}\s]/u.test(password))
    throw new IdentityError(400, 'Inclua uma letra maiúscula, uma minúscula, um número e um símbolo na senha.');
}
export class IdentityService {
  private readonly dummyHash = hashPassword(randomBytes(32).toString('hex'));
  constructor(private readonly store: IdentityStore, private readonly now = Date.now,
    private readonly sendReset?: (email: string, token: string) => Promise<void>) {}
  private credentials(body: unknown) {
    const input = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {};
    const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
    const password = typeof input.password === 'string' ? input.password : '';
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 12 || password.length > 128)
      throw new IdentityError(400, 'Informe um e-mail válido e uma senha de 12 a 128 caracteres.');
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
    requireNewPassword(password);
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) throw new IdentityError(400, 'Informe seu nome (até 100 caracteres).');
    const user: User = { _id: randomUUID(), email, name: name.trim(), passwordHash: await hashPassword(password), createdAt: new Date(this.now()) };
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
    return { message: 'Se esse e-mail estiver cadastrado, você receberá as instruções para recuperar a senha.' };
  }
  async resetPassword(body: unknown) {
    const input = body && typeof body === 'object' ? body as Record<string, unknown> : {};
    if (typeof input.token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(input.token) || typeof input.password !== 'string' || input.password.length < 12 || input.password.length > 128)
      throw new IdentityError(400, 'Informe uma senha de 12 a 128 caracteres e um link válido.');
    requireNewPassword(input.password);
    if (!await this.store.resetPassword(tokenDigest(input.token), await hashPassword(input.password), new Date(this.now())))
      throw new IdentityError(400, 'Link inválido ou expirado. Solicite um novo link.');
    return { message: 'Senha atualizada. Entre com sua nova senha.' };
  }
}
