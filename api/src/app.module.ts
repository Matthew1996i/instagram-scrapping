import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { ReadDatabaseService } from './read-database.service';
import { MonitoringReadService } from './monitoring-read.service';
@Module({
  controllers: [AppController],
  providers: [ReadDatabaseService, {
    provide: MonitoringReadService,
    useFactory: (database: ReadDatabaseService) => new MonitoringReadService(database),
    inject: [ReadDatabaseService],
  }],
})
export class AppModule {}
