import { Module } from '@nestjs/common';
import { DatabaseService } from './database.service';
import { InstagramService } from './instagram.service';
import { QueueService } from './queue.service';
import { MonitoringService } from './monitoring.service';
import { JevService } from './jev.service';

@Module({ providers: [DatabaseService, InstagramService, QueueService, MonitoringService, JevService] })
export class ScraperModule {}
