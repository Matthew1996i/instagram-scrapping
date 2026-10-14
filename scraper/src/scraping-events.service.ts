import { Injectable, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Kafka, logLevel } from 'kafkajs';
import { randomUUID } from 'node:crypto';
import { MongoDatabaseService } from './database.mongo.service';
import { logger } from './logging';
import { assertProfileActive } from './profile-work';

export type ScrapingEvent = { messageId: string; username: string; generation?: string;
  type: 'profile.mapped' | 'profile.refresh_requested' | 'posts.discovered' | 'comments.requested' |
    'comments.completed' | 'discovery.continued' | 'metrics.requested' | 'analysis.requested';
  origin?: 'initial' | 'manual';
  shortcodes?: string[]; shortcode?: string; limit?: number; createdAt: string };
type Input = Omit<ScrapingEvent, 'messageId' | 'createdAt' | 'generation'>;
@Injectable()
export class ScrapingEventsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly topic = 'instagram.scraping.events';
  private readonly kafka = new Kafka({ clientId: 'instagram-scraper-stages',
    brokers: (process.env.KAFKA_BROKERS || '127.0.0.1:9094').split(','), logLevel: logLevel.NOTHING,
    connectionTimeout: 2000, requestTimeout: 5000, retry: { retries: 1 } });
  private readonly producer = this.kafka.producer();
  private readonly consumer = this.kafka.consumer({ groupId: 'instagram-scraping-stages' });
  private handler?: (event: ScrapingEvent) => Promise<void>;
  private timer?: NodeJS.Timeout;
  private active?: Promise<void>;
  private ready = false;
  private stopping = false;
  constructor(private readonly database: MongoDatabaseService) {}
  handle(handler: (event: ScrapingEvent) => Promise<void>) { this.handler = handler; }
  onApplicationBootstrap() {
    if (process.env.COLLECTION_ENABLED === 'false') return;
    this.timer = setInterval(() => void this.flush(), 1000); this.timer.unref();
    void this.flush();
  }
  async emit(input: Input, messageId = randomUUID()) {
    await assertProfileActive();
    const registration = await this.database.collection('registered_profiles').findOne({
      _id: `instagram:${input.username}`, enabled: true } as any);
    if (!registration) return;
    const event: ScrapingEvent = { ...input, messageId, generation: registration.initial_message_id,
      createdAt: new Date().toISOString() };
    await this.database.collection<{ _id: string }>('scraping_events').updateOne({ _id: messageId },
      { $setOnInsert: { ...event } }, { upsert: true });
    logger().info({ event: 'scraping_event_saved', messageId, username: input.username,
      type: input.type }, 'scraping_event_saved');
    void this.flush();
  }
  private flush(): Promise<void> {
    if (this.stopping || !this.handler) return Promise.resolve();
    return this.active ??= this.relay().catch(() => {
      this.ready = false;
      logger().warn({ event: 'scraping_kafka_deferred' }, 'scraping_kafka_deferred');
    }).finally(() => { this.active = undefined; });
  }
  private async relay() {
    if (!this.ready) {
      const admin = this.kafka.admin();
      try {
        await admin.connect();
        await admin.createTopics({ waitForLeaders: true, topics: [{ topic: this.topic,
          numPartitions: 6, replicationFactor: 1 }] });
      } finally { await admin.disconnect(); }
      await this.producer.connect(); await this.consumer.connect();
      await this.consumer.subscribe({ topic: this.topic, fromBeginning: true });
      await this.consumer.run({ partitionsConsumedConcurrently: 6, eachMessage: async ({ message }) => {
        if (!message.value) return;
        let event: ScrapingEvent;
        try { event = JSON.parse(message.value.toString()); }
        catch { logger().warn({ event: 'scraping_event_invalid' }, 'scraping_event_invalid'); return; }
        if (!/^[a-z0-9._]{1,30}$/.test(event.username) || typeof event.messageId !== 'string') return;
        const events = this.database.collection<{ _id: string; consumedAt?: string }>('scraping_events');
        const stored = await events.findOne({ _id: event.messageId });
        if (stored?.consumedAt) return;
        const registration = await this.database.collection('registered_profiles').findOne({
          _id: `instagram:${event.username}`, enabled: true, initial_message_id: event.generation } as any);
        if (registration) await this.handler!(event);
        await events.updateOne({ _id: event.messageId }, { $set: { consumedAt: new Date().toISOString(),
          outcome: registration ? 'accepted' : 'profile_removed_or_replaced' } });
        logger().info({ event: 'scraping_event_consumed', username: event.username,
          messageId: event.messageId, type: event.type, accepted: Boolean(registration) }, 'scraping_event_consumed');
      } });
      this.ready = true;
      logger().info({ event: 'scraping_kafka_ready', partitions: 6 }, 'scraping_kafka_ready');
    }
    for (const item of await this.database.collection('scraping_events').find({ publishedAt: { $exists: false } })
      .sort({ createdAt: 1, _id: 1 }).limit(100).toArray()) {
      const { _id, ...event } = item;
      await this.producer.send({ topic: this.topic, messages: [{ key: item.username,
        value: JSON.stringify(event) }] });
      await this.database.collection('scraping_events').updateOne({ _id },
        { $set: { publishedAt: new Date().toISOString() } });
      logger().info({ event: 'scraping_event_published', username: item.username,
        messageId: item.messageId, type: item.type }, 'scraping_event_published');
    }
  }
  async onModuleDestroy() {
    this.stopping = true; if (this.timer) clearInterval(this.timer);
    await this.active; await this.consumer.disconnect(); await this.producer.disconnect();
  }
}
