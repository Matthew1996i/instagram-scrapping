import { Module } from '@nestjs/common';
import { DatabaseService } from './database.service';
import { InstagramService } from './instagram.service';
import { QueueService } from './queue.service';
import { MonitoringService } from './monitoring.service';
import { JevService } from './jev.service';
import { InitialProfileService } from './initial-profile.service';
import { ScrapingEventsService } from './scraping-events.service';

@Module({ providers: [DatabaseService, ScrapingEventsService, InstagramService, QueueService, MonitoringService, JevService, InitialProfileService] })
export class ScraperModule {}
