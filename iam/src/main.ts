import 'dotenv/config';
import { createServer } from 'node:http';
import { MongoClient } from 'mongodb';
import { IdentityService } from './identity';
import { MongoIdentityStore } from './mongo-store';
import { identityHandler } from './http';
import { resetMailer, invitationMailer } from './mail';
import { WorkspaceService } from './workspaces';
async function main() {
  if (!process.env.IAM_MONGODB_URI) throw new Error('Configure IAM_MONGODB_URI');
  const port = Number(process.env.IAM_PORT || '3005');
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error('Invalid IAM_PORT');
  const client = await new MongoClient(process.env.IAM_MONGODB_URI, { maxPoolSize: 10, serverSelectionTimeoutMS: 5000 }).connect();
  const database = client.db(process.env.IAM_MONGODB_DATABASE || 'instagram_iam'), store = new MongoIdentityStore(database);
  await store.initialize();
  const workspaces = new WorkspaceService(database, invitationMailer());
  await workspaces.initialize();
  const server = createServer(identityHandler(new IdentityService(store, Date.now, resetMailer()), async () => {
    try { await database.command({ ping: 1 }); return true; } catch { return false; }
  }, workspaces));
  server.requestTimeout = 15_000; server.headersTimeout = 10_000;
  server.listen(port, process.env.IAM_HOST || '127.0.0.1', () => console.log(`IAM listening on port ${port}`));
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => server.close(() => { void client.close(); }));
}
void main().catch(() => { console.error('IAM startup failed: verify database and configuration'); process.exitCode = 1; });
