import { Injectable, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import { MongoDatabaseService } from './database.mongo.service';
import { InstagramService } from './instagram.service';
import { MongoQueueService } from './queue.mongo.service';
import { positiveInteger } from './config';
import { logger } from './logging';
import { ProfileMessages } from './initial-profile-messages';
import { ScrapingEventsService } from './scraping-events.service';

@Injectable()
export class InitialProfileService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly owner = randomUUID();
  private readonly log = logger().child({ component: 'initial-profile' });
  private readonly running = new Map<string, Promise<void>>();
  private timer?: NodeJS.Timeout;
  private scan?: Promise<void>;
  private stopping = false;
  private messages?: ProfileMessages;
  constructor(private readonly database: MongoDatabaseService,
    private readonly instagram: InstagramService, private readonly queue: MongoQueueService,
    private readonly events: ScrapingEventsService) {}

  onApplicationBootstrap() {
    if (process.env.COLLECTION_ENABLED === 'false') return;
    this.messages = new ProfileMessages(this.database, () => this.tick());
    void this.messages.start();
    this.timer = setInterval(() => this.tick(), 1000);
    this.timer.unref();
    this.tick();
  }
  private tick() {
    if (this.stopping || this.scan) return;
    this.scan = this.discover().catch(() => this.log.warn({ event: 'initial_profile_scan_deferred' },
      'initial_profile_scan_deferred')).finally(() => { this.scan = undefined; });
  }
  private async discover() {
    void this.messages?.start();
    const at = new Date().toISOString();
    const registrations = this.database.collection('registered_profiles');
    const pending = await registrations.find({ enabled: true, initial_mapping_state: { $ne: 'complete' },
      $and: [
        { $or: [{ initial_message_id: { $exists: false } }, { initial_message_consumed_at: { $exists: true } }] },
        { $or: [{ initial_mapping_lease: { $exists: false } }, { initial_mapping_lease: { $lte: at } }] },
        { $or: [{ initial_mapping_retry_at: { $exists: false } }, { initial_mapping_retry_at: { $lte: at } }] },
      ],
    }).sort({ created_at: -1 }).limit(20).toArray();
    for (const registration of pending) {
      const username = String(registration.username);
      if (this.stopping || this.running.has(username) || this.running.size >= 20) continue;
      const claim = await registrations.updateOne({ _id: registration._id, enabled: true,
        initial_mapping_state: { $ne: 'complete' },
        $and: [
          { $or: [{ initial_mapping_lease: { $exists: false } }, { initial_mapping_lease: { $lte: at } }] },
          { $or: [{ initial_mapping_retry_at: { $exists: false } }, { initial_mapping_retry_at: { $lte: at } }] },
        ],
      }, { $set: { initial_mapping_state: 'running', initial_mapping_owner: this.owner,
        initial_mapping_lease: new Date(Date.now() + 90_000).toISOString() } });
      if (!claim.modifiedCount) continue;
      const operation = this.map(username, registration._id, Boolean(registration.initial_mapping_state))
        .catch(() => this.log.error({ event: 'initial_profile_state_write_failed', username },
          'initial_profile_state_write_failed'))
        .finally(() => { this.running.delete(username); });
      this.running.set(username, operation);
    }
  }
  private async map(username: string, id: unknown, resume: boolean) {
    const registrations = this.database.collection('registered_profiles');
    const filter = { _id: id, initial_mapping_owner: this.owner } as any;
    const started = Date.now();
    const heartbeat = setInterval(() => {
      void registrations.updateOne(filter, { $set: {
        initial_mapping_lease: new Date(Date.now() + 90_000).toISOString(),
      } }).catch(() => undefined);
    }, 15_000);
    heartbeat.unref();
    try {
      const snapshot = await this.database.collection('profiles').findOne({ _id: username } as any,
        { projection: { profileMappedAt: 1 } });
      const needsMapping = !snapshot?.profileMappedAt;
      if (needsMapping) {
        await this.database.collection('jobs').updateMany({ kind: 'profile', target: username, state: 'queued' },
          { $set: { state: 'completed', result: { status: 'delegated_to_initial_profile', queued: false },
            updated_at: new Date().toISOString() } });
        this.log.info({ event: 'initial_profile_started', username, queued: false }, 'initial_profile_started');
        await this.instagram.initialProfile(username);
      }
      if (needsMapping || resume) {
        const enabled = await registrations.findOne({ ...filter, enabled: true });
        if (enabled) {
          const limit = Math.min(2000, positiveInteger(process.env.PROFILE_DISCOVERY_LIMIT, 2000,
            'PROFILE_DISCOVERY_LIMIT'));
          await this.events.emit({ type: 'profile.mapped', username, limit });
        }
      }
      await registrations.updateOne(filter, { $set: { initial_mapping_state: 'complete',
        initial_mapping_completed_at: new Date().toISOString(),
        ...(needsMapping ? { next_run_at: new Date(Date.now() + 3600_000).toISOString() } : {}) },
        $unset: { initial_mapping_owner: '', initial_mapping_lease: '', initial_mapping_retry_at: '', initial_mapping_error: '' } });
      if (needsMapping || resume) this.log.info({ event: 'initial_profile_completed', username,
        queued: false, durationMs: Date.now() - started }, 'initial_profile_completed');
    } catch (error) {
      if (!await registrations.findOne({ ...filter, enabled: true })) return;
      const body = error instanceof HttpException ? error.getResponse() : null;
      const details = body && typeof body === 'object' ? body as Record<string, unknown> : {};
      const status = await this.instagram.readSessionStatus(username);
      const retryAt = Math.max(Date.now() + 30_000,
        Date.parse(String(details.nextRetryAt ?? '')) || 0, Date.parse(status.nextRetryAt ?? '') || 0);
      const reason = String(details.reason ?? details.code ?? 'profile_mapping_failed');
      await registrations.updateOne(filter, { $set: { initial_mapping_state: 'retry',
        initial_mapping_retry_at: new Date(retryAt).toISOString(), initial_mapping_error: reason },
        $unset: { initial_mapping_owner: '', initial_mapping_lease: '' } });
      this.log.warn({ event: 'initial_profile_deferred', username, reason, queued: false,
        nextRetryAt: new Date(retryAt).toISOString() }, 'initial_profile_deferred');
    } finally { clearInterval(heartbeat); }
  }
  async onModuleDestroy() {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    await this.messages?.close();
    await this.scan;
    await Promise.all(this.running.values());
  }
}
