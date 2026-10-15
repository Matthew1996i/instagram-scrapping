import { ConflictException, Injectable, NotFoundException, ServiceUnavailableException, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Document } from 'mongodb';
import { RegistrationDatabaseService } from './registration-database.service';
import { ProfileEventsService } from './profile-events.service';
import { withProfileLifecycleLock, type ProfileLifecycleLease } from './profile-lifecycle-lock';
import { beginProfileRevision, reconcileProfileState } from './profile-subscription-state';
import type { IdentityRequest } from './identity.guard';
import { profileRegistrationView, type WorkspaceAccess } from './workspace-access';
import type { RegisteredProfileRecord, ProfileSubscriptionRecord } from './mongoose-models';
import { readOnlyMode } from './read-only-mode';
import { logger } from './logging';
import { assertWorkspaceAvailable } from './deleted-workspace-fence';
import { resolveRegisteredProfileUsername } from './profile-identity';

type Row = Document & { _id: string };
@Injectable()
export class ProfileSubscriptionsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer?: NodeJS.Timeout;
  private repairing?: Promise<void>;
  constructor(private readonly store: RegistrationDatabaseService, private readonly events: ProfileEventsService) {}
  private get db() { return this.store.database; }
  private get links() { return this.db.collection<Row>('profile_subscriptions'); }
  private id(workspace: WorkspaceAccess, username: string) { return `${workspace.id}:instagram:${username}`; }
  private fence(revision: number) { return { $or: [{ lifecycle_revision: { $lte: revision } }, { lifecycle_revision: { $exists: false } }] }; }
  private async mutate<T>(username: string, action: (revision: number, lease: ProfileLifecycleLease) => Promise<T>) {
    return withProfileLifecycleLock(this.db, username, async lease => {
      const operation = randomUUID(), revision = await beginProfileRevision(this.db, username, lease);
      const token = await this.markDirty(operation, username);
      try {
        await lease.assertOwned();
        const result = await action(revision, lease);
        await reconcileProfileState(this.db, this.events, username, revision, lease);
        await lease.assertOwned();
        await this.clearDirty(operation, token);
        return result;
      } catch (error) {
        // Fresh token prevents an already running repair from clearing this retry intent.
        await this.markDirty(operation, username).catch(() => undefined);
        throw error;
      }
    });
  }
  async enable(identity: IdentityRequest['identity'], username: string) {
    const workspace = identity.workspace, requested = username;
    username = await resolveRegisteredProfileUsername(this.db, requested);
    await this.mutate(username, async revision => {
      await assertWorkspaceAvailable(this.db, workspace.id);
      const at = new Date().toISOString();
      try {
        await this.links.updateOne({ _id: this.id(workspace, username), ...this.fence(revision) }, {
          $set: { enabled: true, updated_at: at, lifecycle_revision: revision }, $setOnInsert: { username, source: 'instagram',
            workspace_id: workspace.id, owner_id: workspace.ownerId, created_by: identity.id, created_at: at },
          $unset: { deleted_at: '' },
        }, { upsert: true, maxTimeMS: 5000 });
      } catch (error) {
        if ((error as { code?: number }).code === 11000) throw new ServiceUnavailableException('Profile changed concurrently. Please retry.');
        throw error;
      }
      await assertWorkspaceAvailable(this.db, workspace.id);
    });
    if (requested !== username && await this.links.findOne({ _id: this.id(workspace, requested), deleted_at: { $exists: false } }, { projection: { _id: 1 }, maxTimeMS: 5000 }))
      await this.stop(workspace, requested, true);
    const link = await this.links.findOne({ _id: this.id(workspace, username) }, { maxTimeMS: 5000 });
    const global = await this.db.collection<Row>('registered_profiles').findOne({ _id: `instagram:${username}` }, { maxTimeMS: 5000 });
    return profileRegistrationView(global as RegisteredProfileRecord, link as ProfileSubscriptionRecord);
  }
  async stop(workspace: WorkspaceAccess, username: string, remove: boolean) {
    if (!await this.links.findOne({ _id: this.id(workspace, username), deleted_at: { $exists: false } }, { projection: { _id: 1 }, maxTimeMS: 5000 }))
      throw new NotFoundException('Registered profile not found');
    await this.mutate(username, async revision => {
      const filter = { _id: this.id(workspace, username), workspace_id: workspace.id, deleted_at: { $exists: false }, ...this.fence(revision) };
      const at = new Date().toISOString();
      const result = await this.links.updateOne(filter, { $set: { enabled: false, lifecycle_revision: revision,
        updated_at: at, ...(remove ? { deleted_at: at } : {}) } }, { maxTimeMS: 5000 });
      if (!result.matchedCount) throw new ServiceUnavailableException('Profile changed concurrently. Please retry.');
    });
    return { removed: remove, enabled: false };
  }
  async correctUsername(workspace: WorkspaceAccess, username: string, handle: string) {
    return this.mutate(username, async revision => {
      const local = { _id: this.id(workspace, username), deleted_at: { $exists: false } };
      if (!await this.links.findOne(local, { projection: { _id: 1 }, maxTimeMS: 5000 }))
        throw new NotFoundException('Registered profile not found');
      if (await this.links.findOne({ username, workspace_id: { $ne: workspace.id }, deleted_at: { $exists: false } },
        { projection: { _id: 1 }, maxTimeMS: 5000 }))
        throw new ConflictException('Este perfil é compartilhado. O usuário de coleta não pode ser alterado por um único workspace.');
      const at = new Date().toISOString();
      const updated = await this.db.collection<Row>('registered_profiles').updateOne({
        _id: `instagram:${username}`, subscription_revision: revision,
      }, { $set: { instagram_username: handle, updated_at: at } }, { maxTimeMS: 5000 });
      if (!updated.matchedCount) throw new ServiceUnavailableException('Profile changed concurrently. Please retry.');
      if (!(await this.links.updateOne({ ...local, ...this.fence(revision) }, {
        $set: { instagram_username: handle, updated_at: at, lifecycle_revision: revision },
      }, { maxTimeMS: 5000 })).matchedCount) throw new ServiceUnavailableException('Profile changed concurrently. Please retry.');
      return { username, instagram_username: handle };
    });
  }
  async releaseWorkspace(workspaceId: string) {
    for await (const link of this.links.find({ workspace_id: workspaceId, deleted_at: { $exists: false } })) {
      try { await this.stop({ id: workspaceId, ownerId: link.owner_id, name: '', grants: [] }, link.username, true); }
      catch (error) { if (await this.links.findOne({ _id: link._id, deleted_at: { $exists: false } })) throw error; }
    }
  }
  private async markDirty(operation: string, username: string) {
    const token = randomUUID();
    await this.db.collection<Row>('profile_subscription_repairs').updateOne({ _id: operation },
      { $set: { username, token, requestedAt: new Date().toISOString() } }, { upsert: true, maxTimeMS: 5000 });
    return token;
  }
  private clearDirty(operation: string, token: string) { return this.db.collection<Row>('profile_subscription_repairs').deleteOne({ _id: operation, token }, { maxTimeMS: 5000 }); }
  onApplicationBootstrap() {
    if (readOnlyMode()) return;
    this.timer = setInterval(() => { this.repairing ??= this.repair().catch(() => {
      logger().warn({ event: 'profile_subscription_repair_deferred' }, 'profile_subscription_repair_deferred');
    }).finally(() => { this.repairing = undefined; }); }, 15000);
    this.timer.unref();
  }
  private async repair() {
    for await (const row of this.db.collection<Row>('profile_subscription_repairs').find().limit(100)) {
      await withProfileLifecycleLock(this.db, row.username, async lease => {
        const revision = await beginProfileRevision(this.db, row.username, lease);
        await reconcileProfileState(this.db, this.events, row.username, revision, lease);
        await lease.assertOwned();
        await this.clearDirty(row._id, row.token);
      });
    }
  }
  async onApplicationShutdown() { if (this.timer) clearInterval(this.timer); await this.repairing; }
}
