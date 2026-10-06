import 'reflect-metadata';
import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { ScraperModule } from './scraper.module';
import { logger, NestLogger } from './logging';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(ScraperModule, { logger: new NestLogger() });
  app.enableShutdownHooks();
  logger().info({ event: 'scraper_started' }, 'scraper_started');
}
void bootstrap().catch(error => {
  logger().fatal({ event: 'startup_failed', error }, 'startup_failed');
  process.exitCode = 1;
});
