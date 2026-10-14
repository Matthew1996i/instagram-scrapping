import { Injectable, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { Kafka, logLevel } from 'kafkajs';
import { randomUUID } from 'node:crypto';
import { RegistrationDatabaseService } from './registration-database.service';
import { logger } from './logging';
import { readOnlyMode, requireWritable } from './read-only-mode';

export type ProfileEvent = { messageId: string; username: string;
  type: 'profile_added' | 'profile_removed'; createdAt: string };
@Injectable()
export class ProfileEventsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly kafka = new Kafka({ clientId: 'instagram-api',
    brokers: (process.env.KAFKA_BROKERS || '127.0.0.1:9094').split(','), logLevel: logLevel.NOTHING,
    connectionTimeout: 2000, requestTimeout: 5000, retry: { retries: 1 } });
  private readonly producer = this.kafka.producer();
  private ready = false;
  private active?: Promise<void>;
  private timer?: NodeJS.Timeout;
  private stopping = false;
  constructor(private readonly store: RegistrationDatabaseService) {}
  onApplicationBootstrap() {
    if (readOnlyMode()) return;
    this.timer = setInterval(() => void this.flush(), 1000);
    this.timer.unref();
    void this.flush();
  }
  async persist(event: ProfileEvent) {
    requireWritable();
    await this.store.database.collection<{ _id: string }>('profile_events').updateOne({ _id: event.messageId },
      { $setOnInsert: { ...event } }, { upsert: true });
    logger().info({ event: 'profile_event_saved', ...event }, 'profile_event_saved');
    void this.flush();
  }
  flush(): Promise<void> {
    if (readOnlyMode()) return Promise.resolve();
    if (this.stopping) return Promise.resolve();
    return this.active ??= this.relay().catch(() => {
      this.ready = false;
      logger().warn({ event: 'profile_kafka_publish_deferred' }, 'profile_kafka_publish_deferred');
    }).finally(() => { this.active = undefined; });
  }
  private async relay() {
    const registrations = this.store.database.collection('registered_profiles');
    const events = this.store.database.collection('profile_events');
    // Repair interrupted registration/event writes using the event ID stored atomically with the registration.
    const legacy = await registrations.find({ enabled: true, initial_mapping_state: { $ne: 'complete' },
      initial_message_id: { $exists: false } }).limit(100).toArray();
    for (const item of legacy) await registrations.updateOne({ _id: item._id, initial_message_id: { $exists: false } },
      { $set: { initial_message_id: randomUUID(), initial_message_at: new Date().toISOString() } });
    // A profile may be subscribed again before its removal event is relayed.
    // Only clear the stale marker if this is still the active registration.
    await registrations.updateMany({ enabled: true, removal_message_id: { $exists: true } },
      { $unset: { removal_message_id: '', removal_message_at: '', delete_requested: '' } });
    const pending = await registrations.find({ $or: [
      { enabled: true, initial_message_id: { $exists: true }, initial_message_consumed_at: { $exists: false } },
      { enabled: false, removal_message_id: { $exists: true } },
    ] }).limit(100).toArray();
    for (const item of pending) {
      const removed = item.enabled === false && item.removal_message_id;
      const messageId = removed ? item.removal_message_id : item.initial_message_id;
      if (!messageId) continue;
      await events.updateOne({ _id: messageId }, { $setOnInsert: { messageId,
        username: item.username, type: removed ? 'profile_removed' : 'profile_added',
        createdAt: (removed ? item.removal_message_at : item.initial_message_at) ?? item.created_at } }, { upsert: true });
      // The registration and captures are the shared source of truth. Removal
      // only stops demand; a later subscriber must reuse the same history.
    }
    if (!this.ready) {
      const admin = this.kafka.admin();
      try {
        await admin.connect();
        await admin.createTopics({ waitForLeaders: true, topics: [{ topic: 'instagram.profile.events',
          numPartitions: 3, replicationFactor: 1 }] });
      } finally { await admin.disconnect(); }
      await this.producer.connect(); this.ready = true;
      logger().info({ event: 'profile_kafka_producer_ready' }, 'profile_kafka_producer_ready');
    }
    for (const item of await events.find({ publishedAt: { $exists: false } }).sort({ createdAt: 1, _id: 1 }).limit(100).toArray()) {
      const event = { messageId: item.messageId, username: item.username, type: item.type, createdAt: item.createdAt };
      await this.producer.send({ topic: 'instagram.profile.events', messages: [
        { key: String(item.username), value: JSON.stringify(event) },
      ] });
      await events.updateOne({ _id: item._id }, { $set: { publishedAt: new Date().toISOString() } });
      logger().info({ event: 'profile_event_published', ...event }, 'profile_event_published');
    }
  }
  async onApplicationShutdown() {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    await this.active;
    await this.producer.disconnect();
  }
}
