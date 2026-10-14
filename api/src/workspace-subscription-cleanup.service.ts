import { Injectable, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { RegistrationDatabaseService } from './registration-database.service';
import { ProfileSubscriptionsService } from './profile-subscriptions.service';
import { readOnlyMode } from './read-only-mode';
import { logger } from './logging';
import { markWorkspaceDeleted, workspaceDeletionFences } from './deleted-workspace-fence';

type Cursor = { afterTime: string; afterId: string };
type DeletedWorkspace = { id: string; deletedAt: string };
const cursorId = 'workspace-subscription-cleanup';
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const validTime = (value: unknown): value is string => typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;
const follows = (next: Cursor, previous?: Cursor) => !previous || next.afterTime > previous.afterTime ||
  next.afterTime === previous.afterTime && next.afterId > previous.afterId;

@Injectable()
export class WorkspaceSubscriptionCleanupService implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer?: NodeJS.Timeout;
  private active?: Promise<void>;
  private stopping = false;
  constructor(private readonly store: RegistrationDatabaseService, private readonly subscriptions: ProfileSubscriptionsService) {}
  onApplicationBootstrap() {
    if (readOnlyMode()) return;
    this.timer = setInterval(() => void this.flush(), 30_000);
    this.timer.unref();
    void this.flush();
  }
  flush(): Promise<void> {
    if (readOnlyMode() || this.stopping) return Promise.resolve();
    return this.active ??= this.cleanup().catch(() => {
      logger().warn({ event: 'workspace_subscription_cleanup_deferred' }, 'workspace_subscription_cleanup_deferred');
    }).finally(() => { this.active = undefined; });
  }
  private async cleanup() {
    const key = process.env.IAM_SERVICE_KEY || process.env.API_KEY;
    if (!key) throw new Error('Internal service key unavailable');
    const settings = this.store.database.collection<{ _id: string } & Partial<Cursor>>('settings');
    const stored = await settings.findOne({ _id: cursorId }, { maxTimeMS: 5000 });
    let cursor: Cursor | undefined;
    if (stored?.afterTime !== undefined || stored?.afterId !== undefined) {
      if (!validTime(stored.afterTime) || typeof stored.afterId !== 'string' || !uuid.test(stored.afterId))
        throw new Error('Invalid cleanup cursor');
      cursor = { afterTime: stored.afterTime, afterId: stored.afterId };
    }
    const url = new URL('/internal/workspaces/deleted', process.env.IAM_URL || 'http://127.0.0.1:3005');
    if (cursor) { url.searchParams.set('afterTime', cursor.afterTime); url.searchParams.set('afterId', cursor.afterId); }
    const response = await fetch(url, { headers: { 'x-internal-key': key }, signal: AbortSignal.timeout(5000),
      cache: 'no-store', redirect: 'error' });
    if (!response.ok) throw new Error('Workspace cleanup feed unavailable');
    const payload = await response.json() as { workspaces?: DeletedWorkspace[]; limit?: number };
    if (!payload || payload.limit !== 100 || !Array.isArray(payload.workspaces) || payload.workspaces.length > 100)
      throw new Error('Invalid workspace cleanup feed');
    let previous = cursor;
    for (const workspace of payload.workspaces) {
      if (!workspace || typeof workspace.id !== 'string' || !uuid.test(workspace.id) || !validTime(workspace.deletedAt))
        throw new Error('Invalid deleted workspace');
      const next = { afterTime: workspace.deletedAt, afterId: workspace.id };
      if (!follows(next, previous)) throw new Error('Unordered workspace cleanup feed');
      previous = next;
    }
    for (const workspace of payload.workspaces) {
      await markWorkspaceDeleted(this.store.database, workspace.id, workspace.deletedAt);
      await this.subscriptions.releaseWorkspace(workspace.id);
      await workspaceDeletionFences(this.store.database).updateOne({ _id: workspace.id },
        { $set: { lastSweptAt: new Date().toISOString() } }, { maxTimeMS: 5000, timeoutMS: 5000 });
      const next = { afterTime: workspace.deletedAt, afterId: workspace.id };
      try {
        const updated = await settings.updateOne({ _id: cursorId,
          afterTime: cursor?.afterTime ?? { $exists: false }, afterId: cursor?.afterId ?? { $exists: false },
        }, { $set: { ...next, updatedAt: new Date().toISOString() } }, { upsert: true, maxTimeMS: 5000 });
        if (!updated.matchedCount && !updated.upsertedCount) return;
      } catch (error) {
        if ((error as { code?: number }).code === 11000) return; // Another replica advanced this cursor.
        throw error;
      }
      cursor = next;
    }
    // Repeat old fences even after the feed cursor advances: interrupted migrations
    // and writes already in flight cannot leave permanent orphan subscriptions.
    const due = new Date(Date.now() - 30_000).toISOString();
    for await (const fence of workspaceDeletionFences(this.store.database).find({ lastSweptAt: { $lte: due } },
      { maxTimeMS: 5000, timeoutMS: 5000 }).sort({ lastSweptAt: 1, _id: 1 }).limit(100)) {
      await this.subscriptions.releaseWorkspace(fence._id);
      await workspaceDeletionFences(this.store.database).updateOne({ _id: fence._id },
        { $set: { lastSweptAt: new Date().toISOString() } }, { maxTimeMS: 5000, timeoutMS: 5000 });
    }
  }
  async onApplicationShutdown() {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    await this.active;
  }
}
