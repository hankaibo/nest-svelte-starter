import 'reflect-metadata';

import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { Logger as PinoLoggerService } from 'nestjs-pino';

import { AppModule } from './app.module.js';
import { configureApp } from './bootstrap.js';
import type { AppConfig } from '@core/config/app-config.type.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, {
    bufferLogs: true,
    routeResolutionStrategy: 'specificity',
    routeConflictPolicy: { duplicate: 'error' },
  });
  configureApp(app);

  const config = app.get(ConfigService<{ app: AppConfig }, true>);
  const port = config.get('app.port', { infer: true });
  const prefix = config.get('app.apiPrefix', { infer: true });

  app.enableShutdownHooks();
  await app.listen(port);
  app
    .get(PinoLoggerService)
    .log(`API listening on http://localhost:${port}/${prefix}/v1 (docs: http://localhost:${port}/docs)`);
}

void bootstrap();
