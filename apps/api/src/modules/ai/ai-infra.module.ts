import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '@core/config/app-config.type.js';
import { AiKeyCipher } from './ai-key-cipher.js';
import { AiProviderModelFactory } from './ai-model.factory.js';
import { AiRepository } from './ai.repository.js';

/** Data + crypto providers shared by the model registry factory and the gateway/admin services. */
@Module({
  providers: [
    AiRepository,
    AiProviderModelFactory,
    {
      provide: AiKeyCipher,
      inject: [ConfigService],
      useFactory: (config: ConfigService<{ app: AppConfig }, true>) =>
        new AiKeyCipher(config.get('app.ai.encryptionKeyBase64', { infer: true })),
    },
  ],
  exports: [AiRepository, AiProviderModelFactory, AiKeyCipher],
})
export class AiInfraModule {}