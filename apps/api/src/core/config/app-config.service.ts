import type { ConfigService } from '@nestjs/config';
import type { AppConfig } from './app-config.type.js';

export type AppConfigService = ConfigService<{ app: AppConfig }, true>;
