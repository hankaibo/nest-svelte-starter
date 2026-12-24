import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { AiConfigurationError, type AiModelDefinition, type AiModuleOptions } from '@nestjs/ai';
import type { LanguageModel } from 'ai';
import { AI_DEFAULT_FEATURE_CODE } from '@starter/contracts';

export interface AiProviderConnection {
  name: string;
  kind: string;
  baseUrl: string;
  apiKey: string;
}

export interface AiModelFeatureSource extends AiProviderConnection {
  code: string;
  model: string;
  maxOutputTokens: number | null;
  timeoutMs: number;
}

/**
 * Thin wrapper around the AI SDK provider factory. Injectable so e2e tests can substitute
 * `@nestjs/ai/testing`'s FakeModel for the admin "test provider" probe.
 */
export class AiProviderModelFactory {
  create(provider: AiProviderConnection, modelId: string): LanguageModel {
    if (provider.kind !== 'openai-compatible') {
      throw new AiConfigurationError(`Unsupported AI provider kind "${provider.kind}"`);
    }
    return createOpenAICompatible({
      name: provider.name,
      baseURL: provider.baseUrl,
      apiKey: provider.apiKey,
    })(modelId);
  }
}

/**
 * Builds the `@nestjs/ai` model registry from enabled `ai_features` rows. Feature codes are
 * the model names business code passes to `AiGatewayService.run()`.
 *
 * `@nestjs/ai` refuses an empty registry, so a fresh install gets an `unconfigured` placeholder
 * under `default`; `AiGatewayService` checks `ai_features` first and never calls it until an
 * admin configures a provider and feature.
 */
export const buildAiModelOptions = (features: ReadonlyArray<AiModelFeatureSource>): AiModuleOptions => {
  const factory = new AiProviderModelFactory();
  const models: Record<string, AiModelDefinition> = {};
  for (const feature of features) {
    models[feature.code] = {
      model: factory.create(
        {
          name: feature.name,
          kind: feature.kind,
          baseUrl: feature.baseUrl,
          apiKey: feature.apiKey,
        },
        feature.model,
      ),
      ...(feature.maxOutputTokens !== null ? { maxOutputTokens: feature.maxOutputTokens } : {}),
      timeout: feature.timeoutMs,
    };
  }
  if (Object.keys(models).length === 0) {
    models[AI_DEFAULT_FEATURE_CODE] = {
      model: factory.create(
        { name: 'unconfigured', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'unconfigured' },
        'unconfigured',
      ),
    };
  }
  return { models, defaults: { retry: { attempts: 2 } } };
};