import { MongoServerError, type Db } from 'mongodb';
import type { IdentityStore, Session, User, UserProfileUpdate } from './identity';
export class MongoIdentityStore implements IdentityStore {
  constructor(private readonly database: Db) {}
  async initialize() {
    await this.database.collection<User>('users').createIndex({ email: 1 }, { unique: true });
    await this.database.collection<User>('users').createIndex({ 'passwordReset.digest': 1 }, { unique: true, sparse: true });
    await this.database.collection<Session>('sessions').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await this.database.collection('auth_limits').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  }
  async createUser(user: User) {
    try { await this.database.collection<User>('users').insertOne(user); return true; }
    catch (error) { if (error instanceof MongoServerError && error.code === 11000) return false; throw error; }
  }
  userByEmail(email: string) { return this.database.collection<User>('users').findOne({ email }); }
  userById(_id: string) { return this.database.collection<User>('users').findOne({ _id }); }
  async updateUser(id: string, updates: UserProfileUpdate, credentialVersion: number) {
    const filter = { _id: id, ...(credentialVersion === 0 ? { $or: [{ credentialVersion: 0 }, { credentialVersion: { $exists: false } }] } : { credentialVersion }) };
    const result = await this.database.collection<User>('users').updateOne(filter, { $set: updates,
      ...(updates.passwordHash ? { $inc: { credentialVersion: 1 }, $unset: { passwordReset: '' } } : {}) });
    return result.matchedCount === 1;
  }
  async createSession(session: Session) { await this.database.collection<Session>('sessions').insertOne(session); }
  session(_id: string) { return this.database.collection<Session>('sessions').findOne({ _id }); }
  async revoke(_id: string) { await this.database.collection<Session>('sessions').deleteOne({ _id }); }
  async requestReset(_id: string, digest: string, expiresAt: Date) {
    await this.database.collection<User>('users').updateOne({ _id }, { $set: { passwordReset: { digest, expiresAt } } });
  }
  async resetPassword(digest: string, passwordHash: string, now: Date) {
    const result = await this.database.collection<User>('users').updateOne(
      { 'passwordReset.digest': digest, 'passwordReset.expiresAt': { $gt: now } },
      { $set: { passwordHash }, $unset: { passwordReset: '' }, $inc: { credentialVersion: 1 } });
    return result.modifiedCount === 1;
  }
  async consumeLimit(key: string, limit: number, now: number) {
    const bucket = Math.floor(now / 600_000), _id = `${key}:${bucket}`;
    const record = await this.database.collection<{ _id: string; count: number; expiresAt: Date }>('auth_limits').findOneAndUpdate(
      { _id }, { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((bucket + 2) * 600_000) } },
      { upsert: true, returnDocument: 'after' });
    return Boolean(record && record.count <= limit);
  }
}
