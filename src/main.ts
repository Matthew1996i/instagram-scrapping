import 'reflect-metadata';
import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { positiveInteger } from './config';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { logger, NestLogger, requestContext } from './logging';

async function bootstrap(): Promise<void> {
  if (!process.env.API_KEY || process.env.API_KEY === 'replace-with-a-long-random-secret') {
    throw new Error('Set a strong API_KEY in .env before starting the server');
  }
  const app = await NestFactory.create(AppModule, { logger: new NestLogger() });
  app.use((req: IncomingMessage & { route?: { path: string } }, res: ServerResponse, next: () => void) => {
    const requestId = randomUUID(); const started = Date.now();
    res.setHeader('x-request-id', requestId);
    requestContext.run({ requestId }, () => {
      res.once('finish', () => {
        const path = req.route?.path || 'unmatched';
        const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : path === '/health' ? 'debug' : 'info';
        logger()[level]({ component:'http',event:'http_request',requestId,method:req.method,route:path,status:res.statusCode,durationMs:Date.now()-started },'http_request');
      });
      next();
    });
  });
  app.enableShutdownHooks();
  await app.listen(positiveInteger(process.env.PORT, 3000, 'PORT'), '0.0.0.0');
}

void bootstrap().catch(error => { logger().fatal({event:'startup_failed',error},'startup_failed'); process.exitCode=1; });
