import {
  BadGatewayException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AiService } from '@nestjs/ai';
import {
  AI_FEATURE_CODE_PATTERN,
  AI_PROVIDER_KINDS,
  type AiFeature,
  type AiProvider,
  type AiProviderKind,
  type AiProviderTestResult,
  type CreateAiProviderInput,
  type TestAiProviderInput,
  type UpdateAiProviderInput,
  type UpsertAiFeatureInput,
} from '@starter/contracts';
import type { AiFeatureRow, AiProviderRow } from '@core/database/schema/index.js';
import { AiKeyCipher } from './ai-key-cipher.js';
import { AiProviderModelFactory } from './ai-model.factory.js';
import { AiRepository } from './ai.repository.js';

const validationError = (errors: Record<string, string>): UnprocessableEntityException =>
  new UnprocessableEntityException({ statusCode: 422, message: 'Validation failed', errors });

const asProviderKind = (value: string): AiProviderKind =>
  AI_PROVIDER_KINDS.includes(value as AiProviderKind) ? (value as AiProviderKind) : 'openai-compatible';

export const toAiProvider = (row: AiProviderRow): AiProvider => ({
  id: row.id,
  name: row.name,
  kind: asProviderKind(row.kind),
  baseUrl: row.baseUrl,
  apiKeyLast4: row.apiKeyLast4 ?? null,
  enabled: row.enabled,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

export const toAiFeature = (row: AiFeatureRow): AiFeature => ({
  code: row.code,
  providerId: row.providerId,
  model: row.model,
  maxOutputTokens: row.maxOutputTokens ?? null,
  timeoutMs: row.timeoutMs,
  enabled: row.enabled,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

/** Platform-admin CRUD for AI providers (keys encrypted, masked on read) and features. */
@Injectable()
export class AiAdminService {
  private readonly logger = new Logger(AiAdminService.name);

  constructor(
    private readonly repository: AiRepository,
    private readonly cipher: AiKeyCipher,
    private readonly modelFactory: AiProviderModelFactory,
    private readonly ai: AiService,
  ) {}

  async listProviders(): Promise<AiProvider[]> {
    const rows = await this.repository.listProviders();
    return rows.map(toAiProvider);
  }

  async createProvider(input: CreateAiProviderInput): Promise<AiProvider> {
    const encrypted = this.cipher.encrypt(input.apiKey);
    const row = await this.repository.insertProvider({
      name: input.name,
      kind: input.kind,
      baseUrl: input.baseUrl,
      apiKeyCiphertext: encrypted.ciphertext,
      apiKeyLast4: encrypted.last4,
      enabled: input.enabled,
    });
    return toAiProvider(row);
  }

  async updateProvider(id: string, input: UpdateAiProviderInput): Promise<AiProvider> {
    const existing = await this.repository.findProviderById(id);
    if (!existing) throw new NotFoundException('AI provider not found');

    const patch: Parameters<AiRepository['updateProvider']>[1] = {};
    if (input.name !== undefined) patch.name = input.name;
    if (input.baseUrl !== undefined) patch.baseUrl = input.baseUrl;
    if (input.enabled !== undefined) patch.enabled = input.enabled;
    if (input.apiKey !== undefined) {
      const encrypted = this.cipher.encrypt(input.apiKey);
      patch.apiKeyCiphertext = encrypted.ciphertext;
      patch.apiKeyLast4 = encrypted.last4;
    }
    const row = await this.repository.updateProvider(id, patch);
    if (!row) throw new NotFoundException('AI provider not found');
    return toAiProvider(row);
  }

  async listFeatures(): Promise<AiFeature[]> {
    const rows = await this.repository.listFeatures();
    return rows.map(toAiFeature);
  }

  async putFeature(code: string, input: UpsertAiFeatureInput): Promise<AiFeature> {
    if (!AI_FEATURE_CODE_PATTERN.test(code)) {
      throw validationError({ code: 'code must be lowercase letters, digits, "-" or "_" (max 60 chars)' });
    }
    const provider = await this.repository.findProviderById(input.providerId);
    if (!provider) {
      throw validationError({ providerId: 'Unknown provider' });
    }
    const row = await this.repository.upsertFeature(code, {
      providerId: input.providerId,
      model: input.model,
      maxOutputTokens: input.maxOutputTokens ?? null,
      timeoutMs: input.timeoutMs,
      enabled: input.enabled,
    });
    return toAiFeature(row);
  }

  /** Sends one minimal request through a temporarily built provider model to verify the key. */
  async testProvider(id: string, input: TestAiProviderInput): Promise<AiProviderTestResult> {
    const provider = await this.repository.findProviderById(id);
    if (!provider) throw new NotFoundException('AI provider not found');

    let model = input.model;
    if (!model) {
      const feature = await this.repository.findFirstFeatureByProvider(id);
      if (!feature) {
        throw validationError({ model: 'No model configured for this provider' });
      }
      model = feature.model;
    }

    let apiKey: string;
    try {
      apiKey = this.cipher.decrypt(provider.apiKeyCiphertext);
    } catch {
      throw new ServiceUnavailableException({
        statusCode: 503,
        message: 'Stored API key cannot be decrypted; rotate the key',
        code: 'AI_KEY_UNREADABLE',
      });
    }

    const languageModel = this.modelFactory.create(
      { name: provider.name, kind: provider.kind, baseUrl: provider.baseUrl, apiKey },
      model,
    );
    const startedAt = Date.now();
    try {
      const result = await this.ai.generateText({
        model: languageModel,
        prompt: 'Reply with the single word OK.',
        maxOutputTokens: 8,
        timeout: '15s',
        retry: false,
      });
      return {
        ok: true,
        provider: asProviderKind(provider.kind),
        model,
        latencyMs: Date.now() - startedAt,
        usage: {
          inputTokens: result.usage.inputTokens,
          outputTokens: result.usage.outputTokens,
          totalTokens: result.usage.totalTokens,
        },
      };
    } catch (error) {
      // Never log or return the provider's raw error: it may echo URLs or request details.
      this.logger.warn(
        `AI provider test failed (provider=${provider.id}): ${error instanceof Error ? error.name : 'unknown error'}`,
      );
      throw new BadGatewayException({
        statusCode: 502,
        message: 'AI provider test failed',
        code: 'AI_PROVIDER_TEST_FAILED',
      });
    }
  }
}