import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { OutboxModule, OutboxStorage } from '@nestjs/outbox';
import { PostgresOutboxStore, fromDrizzle } from '@nestjs/outbox/postgres';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ScheduleModule } from '@nestjs/schedule';
import { LoggerModule } from 'nestjs-pino';

import type { AppConfig } from '@core/config/app-config.type.js';
import configuration from '@core/config/configuration.js';
import { DatabaseModule, DRIZZLE } from '@core/database/database.module.js';
import { StorageModule } from '@core/storage/storage.module.js';
import { OutboxMaintenanceService } from '@core/outbox/outbox-maintenance.service.js';
import type { DrizzleDb } from '@core/database/database.js';
import { HealthModule } from '@core/health/health.module.js';
import { FilesModule } from '@modules/files/files.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      envFilePath: ['.env', '../../.env'],
      load: [configuration],
    }),

    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService<{ app: AppConfig }, true>) => {
        const nodeEnv = configService.get('app.nodeEnv', { infer: true });
        return {
          pinoHttp: {
            level: configService.get('app.logLevel', { infer: true }),
            autoLogging: nodeEnv !== 'test',
            redact: {
              paths: [
                'req.headers.authorization',
                'req.headers.cookie',
                'res.headers["set-cookie"]',
                'req.body.password',
                'req.body.refreshToken',
                'req.body.token',
                'req.body.identityToken',
              ],
              censor: '[redacted]',
            },
            transport:
              nodeEnv === 'development'
                ? {
                    target: 'pino-pretty',
                    options: { singleLine: true, colorize: true, translateTime: 'SYS:HH:MM:ss.l' },
                  }
                : undefined,
          },
        };
      },
    }),

    DatabaseModule,
    StorageModule,

    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }]),

    OutboxModule.forRoot(),

    ScheduleModule.forRoot(),

    FilesModule,
    HealthModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    OutboxMaintenanceService,
    {
      provide: PostgresOutboxStore,
      inject: [DRIZZLE, OutboxStorage],
      useFactory: (db: DrizzleDb, storage: OutboxStorage) =>
        new PostgresOutboxStore({ executor: fromDrizzle(db as any), migrate: false }, storage),
    },
  ],
})
export class AppModule {}
