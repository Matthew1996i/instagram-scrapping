import { Injectable, OnModuleInit, OnApplicationShutdown } from '@nestjs/common';
import { MongoClient, type Db } from 'mongodb';
import { readOnlyMode } from './read-only-mode';
import { migrateProfileSubscriptions } from './profile-subscription-migration';

/** Writes configuration and events; collected Instagram data stays read only in the API. */
@Injectable()
export class RegistrationDatabaseService implements OnModuleInit, OnApplicationShutdown {
  private client?: MongoClient;
  database!: Db;
  async onModuleInit() {
    const uri = process.env.REGISTRATION_MONGODB_URI || process.env.MONGODB_URI;
    if (!uri) throw new Error('Set MONGODB_URI for profile registration');
    this.client = await new MongoClient(uri, { maxPoolSize: 5, serverSelectionTimeoutMS: 5000 }).connect();
    this.database = this.client.db(process.env.MONGODB_DATABASE || 'instagram');
    await this.database.collection('http_rate_limits').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await this.database.collection('media_image_cache').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await this.database.collection('registered_profiles').createIndex({ owner_id: 1, username: 1 });
    await this.database.collection('profile_subscriptions').createIndex({ workspace_id: 1, username: 1 }, { unique: true });
    await this.database.collection('profile_subscriptions').createIndex({ username: 1, enabled: 1 });
    await this.database.collection('deleted_workspace_subscriptions').createIndex({ lastSweptAt: 1, _id: 1 });
    if (!readOnlyMode()) await migrateProfileSubscriptions(this.database);
  }
  async onApplicationShutdown() { await this.client?.close(); }
}
