import { type INestApplication, VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { Logger as PinoLoggerService } from 'nestjs-pino';

import type { AppConfig } from '@core/config/app-config.type.js';
import { HttpExceptionFilter } from '@core/filters/http-exception.filter.js';

/** Wires the HTTP layer the same way in `main.ts` and in the e2e tests. */
export function configureApp(app: INestApplication): INestApplication {
  const config = app.get(ConfigService<{ app: AppConfig }, true>);
  const nodeEnv = config.get('app.nodeEnv', { infer: true });
  const apiPrefix = config.get('app.apiPrefix', { infer: true });
  const webOrigins = config.get('app.webOrigins', { infer: true });
  const trustProxy = config.get('app.trustProxy', { infer: true });

  if (trustProxy) {
    const instance = app.getHttpAdapter().getInstance() as { set?: (k: string, v: unknown) => void };
    instance.set?.('trust proxy', 1);
  }

  app.useLogger(app.get(PinoLoggerService));
  app.use(helmet());
  app.enableCors({ origin: webOrigins, credentials: true });

  app.setGlobalPrefix(apiPrefix);
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });

  app.useGlobalFilters(new HttpExceptionFilter());

  // Cross-site request forgery checks for browser requests (Origin / Fetch Metadata).
  app.enableCsrfProtection({ trustedOrigins: webOrigins });

  if (nodeEnv !== 'production' && nodeEnv !== 'test') {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('Nest Svelte Starter API')
      .setDescription('NestJS 12 batteries-included API (session cookie + bearer token auth, outbox, mail)')
      .setVersion('0.1.0')
      .addCookieAuth('__Host-sid')
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('docs', app, document);
  }

  return app;
}
