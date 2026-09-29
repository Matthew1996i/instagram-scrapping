import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { positiveInteger, validateUsername } from './config';
import { InstagramService } from './instagram.service';
import type { Profile } from './instagram.types';
import { DatabaseService } from './database.service';
import { QueueService } from './queue.service';

@Injectable()
export class CollectionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CollectionService.name);
  private readonly intervalMs = positiveInteger(process.env.POLL_INTERVAL_SECONDS, 3600, 'POLL_INTERVAL_SECONDS') * 1000;
  private readonly targets = (process.env.MONITOR_PROFILES || '').split(',').map((value) => value.trim()).filter(Boolean).map(validateUsername);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly instagram: InstagramService, private readonly database: DatabaseService, private readonly queue: QueueService) {}

  onModuleInit(): void {
    // Persistent account/feed scheduling is owned by MonitoringService.
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async snapshots(): Promise<Record<string, Profile>> {
    return this.database.profiles();
  }

  async collect(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (const username of this.targets) {
        try {
          await this.queue.enqueue('profile', username);
        } catch (error) {
          this.logger.warn(`Could not collect ${username}: ${String(error)}`);
        }
      }
    } finally {
      this.running = false;
    }
  }
}
