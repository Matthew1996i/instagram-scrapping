import { Kafka, logLevel } from 'kafkajs';
import type { MongoDatabaseService } from './database.mongo.service';
import { logger } from './logging';
import { profileAdded, profileRemoved } from './profile-work';
export class ProfileMessages {
  private readonly kafka = new Kafka({ clientId: 'instagram-scraper',
    brokers: (process.env.KAFKA_BROKERS || '127.0.0.1:9094').split(','),
    logLevel: logLevel.NOTHING, connectionTimeout: 3000, requestTimeout: 5000, retry: { retries: 2 } });
  private readonly consumer = this.kafka.consumer({ groupId: 'instagram-initial-profile' });
  private connected = false;
  private connecting = false;
  private stopping = false;
  constructor(private readonly database: MongoDatabaseService, private readonly receive: () => void) {}
  async start() {
    if (this.connected || this.connecting || this.stopping) return;
    this.connecting = true;
    try {
      await this.consumer.connect();
      await this.consumer.subscribe({ topic: 'instagram.profile.events', fromBeginning: true });
      await this.consumer.run({ partitionsConsumedConcurrently: 3, eachMessage: async ({ message }) => {
        if (!message.value) return;
        let event;
        try { event = JSON.parse(message.value.toString()); }
        catch { logger().warn({ event: 'profile_event_invalid' }, 'profile_event_invalid'); return; }
        if (!/^[a-z0-9._]{1,30}$/.test(event.username) || !['profile_added', 'profile_removed'].includes(event.type)) return;
        const registrations = this.database.collection('registered_profiles');
        const registration = await registrations.findOne({ _id: `instagram:${event.username}`, enabled: true } as any);
        if (registration) {
          profileAdded(event.username);
          if (event.type === 'profile_added' && registration.initial_message_id === event.messageId && !registration.initial_message_consumed_at)
            await registrations.updateOne({ _id: registration._id }, { $set: {
              initial_message_consumed_at: new Date().toISOString(),
              initial_mapping_retry_at: new Date().toISOString(),
            } });
        } else profileRemoved(event.username);
        await this.database.collection<{ _id: string }>('profile_events').updateOne({ _id: event.messageId },
          { $set: { consumedAt: new Date().toISOString() } });
        logger().info({ event: 'profile_event_consumed', username: event.username, type: event.type,
          messageId: event.messageId }, 'profile_event_consumed');
        this.receive();
      } });
      this.connected = true;
      logger().info({ event: 'profile_kafka_consumer_ready' }, 'profile_kafka_consumer_ready');
    } catch { logger().warn({ event: 'profile_kafka_unavailable' }, 'profile_kafka_unavailable'); }
    finally { this.connecting = false; }
  }
  async close() { this.stopping = true; await this.consumer.disconnect(); }
}
