import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { AuthenticationModule } from '@nestjs/authentication';
import { AuthorizationModule } from '@nestjs/authorization';
import { OutboxModule, OutboxStorage } from '@nestjs/outbox';
import { PostgresOutboxStore, fromDrizzle } from '@nestjs/outbox/postgres';
import { ThrottlerModule } from '@nestjs/throttler';
import { ScheduleModule } from '@nestjs/schedule';
import { LoggerModule } from 'nestjs-pino';

import type { AppConfig } from '@core/config/app-config.type.js';
import configuration from '@core/config/configuration.js';
import { DatabaseModule, DRIZZLE } from '@core/database/database.module.js';
import { HttpExceptionFilter } from '@core/filters/http-exception.filter.js';
import { StorageModule } from '@core/storage/storage.module.js';
import { AppThrottlerGuard } from '@core/throttling/app-throttler.guard.js';
import { OutboxMaintenanceService } from '@core/outbox/outbox-maintenance.service.js';
import type { DrizzleDb } from '@core/database/database.js';
import { HealthModule } from '@core/health/health.module.js';
import { AccountModule } from '@modules/account/account.module.js';
import { AdminInsightsModule } from '@modules/admin-insights/admin-insights.module.js';
import { AdminManagementModule } from '@modules/admin-management/admin-management.module.js';
import { AiGatewayModule } from '@modules/ai/ai.module.js';
import { AuditModule } from '@modules/audit/audit.module.js';
import { BillingModule } from '@modules/billing/billing.module.js';
import { EntitlementsModule } from '@modules/entitlements/entitlements.module.js';
import { FilesModule } from '@modules/files/files.module.js';
import { PlatformAdminModule } from '@modules/platform-admin/platform-admin.module.js';
import { SampleModule } from '@modules/sample/sample.module.js';
import { SyncModule } from '@modules/sync/sync.module.js';
import { TenantAuthModule } from '@modules/tenant-auth/tenant-auth.module.js';
import { TenantsModule } from '@modules/tenants/tenants.module.js';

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
                'req.body.identityToken',
                'req.body.authorizationCode',
                'req.body.apiKey',
                'req.body.receipt',
                'req.body.signedPayload',
                'req.body.signedTransactionInfo',
                'req.body.signedRenewalInfo',
                'req.body.clientSecret',
                'req.body.client_secret',
                'res.body.accessToken',
                'res.body.refreshToken',
                'res.body.password',
                'res.body.apiKey',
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

    AuthenticationModule.forRootAsync({
      inject: [ConfigService],
      globalGuard: false,
      useFactory: (configService: ConfigService<{ app: AppConfig }, true>) => ({
        accessToken: {
          key: configService.get('app.auth.jwtSecret', { infer: true }),
          issuer: configService.get('app.auth.jwtIssuer', { infer: true }),
          audience: configService.get('app.auth.jwtAudience', { infer: true }),
          ttl: configService.get('app.auth.accessTokenTtl', { infer: true }),
        },
        refreshToken: {
          ttl: configService.get('app.auth.refreshTokenTtl', { infer: true }),
          absoluteTtl: configService.get('app.auth.refreshTokenAbsoluteTtl', { infer: true }),
        },
      }),
    }),

    AuthorizationModule.forRoot({ globalGuard: false }),

    PlatformAdminModule,
    TenantAuthModule,
    TenantsModule,
    AuditModule,
    SyncModule,
    SampleModule,
    AdminManagementModule,
    AdminInsightsModule,
    EntitlementsModule,
    BillingModule,
    AiGatewayModule,
    FilesModule,
    AccountModule,
    HealthModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: HttpExceptionFilter },
    { provide: APP_GUARD, useClass: AppThrottlerGuard },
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
