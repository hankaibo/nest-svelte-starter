import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { AuthenticationModule } from '@nestjs/authentication';
import { AuthorizationModule } from '@nestjs/authorization';
import { LogMailTransport, MailModule, SmtpTransport } from '@nestjs/mail';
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
import { AdminModule } from '@modules/admin/admin.module.js';
import { AuthModule } from '@modules/auth/auth.module.js';
import { FilesModule } from '@modules/files/files.module.js';
import { NotesModule } from '@modules/notes/notes.module.js';
import { UsersModule } from '@modules/users/users.module.js';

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

    MailModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService<{ app: AppConfig }, true>) => {
        const smtpUrl = configService.get('app.mail.smtpUrl', { infer: true });
        return {
          from: configService.get('app.mail.from', { infer: true }),
          transport: smtpUrl ? new SmtpTransport({ url: smtpUrl }) : new LogMailTransport({ body: true }),
        };
      },
    }),

    OutboxModule.forRoot(),

    ScheduleModule.forRoot(),

    AuthenticationModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService<{ app: AppConfig }, true>) => ({
        session: {
          absoluteTtl: configService.get('app.auth.sessionAbsoluteTtl', { infer: true }),
          idleTtl: configService.get('app.auth.sessionIdleTtl', { infer: true }),
          trustedOrigins: configService.get('app.webOrigins', { infer: true }),
        },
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
        emailVerification: {
          url: configService.get('app.auth.emailVerifyUrl', { infer: true }),
        },
        passwordReset: {
          url: configService.get('app.auth.passwordResetUrl', { infer: true }),
        },
        magicLink: {
          url: configService.get('app.auth.magicLinkUrl', { infer: true }),
          bindToBrowser: true,
        },
      }),
    }),

    AuthorizationModule.forRoot(),

    UsersModule,
    AuthModule,
    AdminModule,
    NotesModule,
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
