import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { CollectionService } from './collection.service';
import { InstagramService } from './instagram.service';
import { DatabaseService } from './database.service';
import { QueueService } from './queue.service';
import { MonitoringService } from './monitoring.service';
import { JevService } from './jev.service';

@Module({
  controllers: [AppController],
  providers: [DatabaseService, InstagramService, QueueService, CollectionService, MonitoringService, JevService],
})
export class AppModule {}
