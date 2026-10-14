import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { IdentityGuard } from './identity.guard';
import { RateLimitGuard } from './rate-limit.guard';
import { AppController } from './app.controller';
import { ReadDatabaseService } from './read-database.service';
import { MonitoringReadService } from './monitoring-read.service';
import { RegistrationDatabaseService } from './registration-database.service';
import { ProfileEventsService } from './profile-events.service';
import { RegistrationsController } from './registrations.controller';
import { ProfileSubscriptionsService } from './profile-subscriptions.service';
import { WorkspaceSubscriptionCleanupService } from './workspace-subscription-cleanup.service';
import { ImagesController } from './images.controller';
import { SettingsController } from './settings.controller';
import { BrandController } from './brand.controller';
@Module({
  controllers: [AppController, RegistrationsController, ImagesController, SettingsController, BrandController],
  providers: [ReadDatabaseService, RegistrationDatabaseService, ProfileEventsService, ProfileSubscriptionsService, WorkspaceSubscriptionCleanupService, IdentityGuard,
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_GUARD, useExisting: IdentityGuard }, {
    provide: MonitoringReadService,
    useFactory: (database: ReadDatabaseService, writer: RegistrationDatabaseService) => new MonitoringReadService(database, writer),
    inject: [ReadDatabaseService, RegistrationDatabaseService],
  }],
})
export class AppModule {}
