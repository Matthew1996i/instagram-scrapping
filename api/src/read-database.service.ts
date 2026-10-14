import { Injectable, OnModuleInit, OnApplicationShutdown } from '@nestjs/common';
import { type Collection, type Db, type Document } from 'mongodb';
import { createConnection, type Connection } from 'mongoose';
import { createDomainModels, type DomainModels } from './mongoose-models';
import { DatabaseQueries } from './database-queries';
/** API connection: no index creation, migrations, capture replay or writes. */
@Injectable()
export class ReadDatabaseService extends DatabaseQueries implements OnModuleInit, OnApplicationShutdown {
  private connection?: Connection;
  models!: DomainModels;
  private get database(): Db {
    if (!this.connection?.db) throw new Error('Database connection is not ready');
    return this.connection.db;
  }
  collection<T extends Document = Document>(name: string): Collection<T> { return this.database.collection<T>(name); }
  async onModuleInit(): Promise<void> {
    const uri = process.env.API_MONGODB_URI || process.env.MONGODB_URI;
    if (!uri) throw new Error('Set API_MONGODB_URI or MONGODB_URI');
    this.connection = await createConnection(uri, {
      dbName: process.env.MONGODB_DATABASE || 'instagram', maxPoolSize: 5,
      serverSelectionTimeoutMS: 15000, connectTimeoutMS: 15000, autoIndex: false, autoCreate: false,
    }).asPromise();
    this.models = createDomainModels(this.connection);
  }
  async onApplicationShutdown(): Promise<void> { await this.connection?.close(); }
  async health(): Promise<boolean> {
    try { await this.database.command({ ping: 1 }); return true; } catch { return false; }
  }
}
