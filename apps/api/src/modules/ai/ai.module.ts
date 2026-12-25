import { Module } from '@nestjs/common';
import { AiModule as NestAiModule } from '@nestjs/ai';
import { EntitlementsModule } from '@modules/entitlements/entitlements.module.js';
import { PlatformAdminModule } from '@modules/platform-admin/platform-admin.module.js';
import { AdminAiController } from './ai-admin.controller.js';
import { AiAdminService } from './ai-admin.service.js';
import { AiGatewayService } from './ai-gateway.service.js';
import { AiInfraModule } from './ai-infra.module.js';
import { AiKeyCipher } from './ai-key-cipher.js';
import { AiMeterService } from './ai-meter.service.js';
import { AiUsageMaintenanceService } from './ai-usage-maintenance.service.js';
import { buildAiModelOptions } from './ai-model.factory.js';
import { AiRepository } from './ai.repository.js';

@Module({
  imports: [
    AiInfraModule,
    EntitlementsModule,
    PlatformAdminModule,
    NestAiModule.forRootAsync({
      isGlobal: true,
      imports: [AiInfraModule],
      inject: [AiRepository, AiKeyCipher],
      useFactory: async (repository: AiRepository, cipher: AiKeyCipher) => {
        const rows = await repository.findEnabledFeaturesForRegistry();
        return buildAiModelOptions(
          rows.map((row) => ({
            code: row.code,
            model: row.model,
            maxOutputTokens: row.maxOutputTokens,
            timeoutMs: row.timeoutMs,
            name: row.providerName,
            kind: row.providerKind,
            baseUrl: row.providerBaseUrl,
            apiKey: cipher.decrypt(row.apiKeyCiphertext),
          })),
        );
      },
    }),
  ],
  controllers: [AdminAiController],
  providers: [AiMeterService, AiUsageMaintenanceService, AiGatewayService, AiAdminService],
  exports: [AiGatewayService, AiMeterService],
})
export class AiGatewayModule {}