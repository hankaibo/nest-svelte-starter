import {
  BadGatewayException,
  HttpException,
  Injectable,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AiBudgetExceededError,
  AiConfigurationError,
  AiModelError,
  AiOutputError,
  AiService,
  type AiCallOptions,
  type AiSchema,
  type AiUsageEvent,
  type InferSchemaOutput,
} from '@nestjs/ai';
import { EntitlementService } from '@modules/entitlements/entitlement.service.js';
import { quotaExceeded } from '@modules/entitlements/entitlement-quota.js';
import { AiMeterService, type AiUsageAmounts } from './ai-meter.service.js';
import { AiRepository } from './ai.repository.js';

export interface AiGatewayRunOptions {
  tenantId: string;
  userId?: string | null;
  /** `ai_features.code`; must also be a model registered at startup. */
  feature: string;
  instructions?: string;
  prompt?: string;
  messages?: AiCallOptions['messages'];
  schemaName?: string;
  schemaDescription?: string;
  /** Defaults to the feature's `maxOutputTokens`. */
  maxOutputTokens?: number;
  /** Correlation id stored on the usage event. */
  requestId?: string;
}

export interface AiGatewayTextResult {
  text: string;
  feature: string;
  provider: string;
  model: string;
  latencyMs: number;
  usage: AiUsageAmounts;
  cost?: number;
}

export interface AiGatewayObjectResult<T> extends AiGatewayTextResult {
  object: T;
}

const normalizeUsage = (usage: Partial<AiUsageAmounts> | undefined): AiUsageAmounts => {
  const inputTokens = Math.max(0, Math.round(usage?.inputTokens ?? 0));
  const outputTokens = Math.max(0, Math.round(usage?.outputTokens ?? 0));
  const totalTokens = Math.max(0, Math.round(usage?.totalTokens ?? inputTokens + outputTokens));
  return { inputTokens, outputTokens, totalTokens };
};

const addUsage = (acc: AiUsageAmounts, usage: { inputTokens: number; outputTokens: number; totalTokens: number }): AiUsageAmounts => ({
  inputTokens: acc.inputTokens + (usage.inputTokens ?? 0),
  outputTokens: acc.outputTokens + (usage.outputTokens ?? 0),
  totalTokens: acc.totalTokens + (usage.totalTokens ?? 0),
});

/** Reserved token budget before a call; under-counting actual usage by a full budget is impossible. */
const DEFAULT_RESERVED_OUTPUT_TOKENS = 512;

interface MappedAiError {
  errorCode: string;
  exception: HttpException;
}

/**
 * Thin governance layer over `@nestjs/ai`: resolves the feature's provider/model from the DB,
 * enforces the monthly tenant quota, delegates timeouts/retries/provider HTTP to the official
 * `AiService`, and records every provider-reaching run in the usage ledger.
 */
@Injectable()
export class AiGatewayService {
  constructor(
    private readonly ai: AiService,
    private readonly repository: AiRepository,
    private readonly meter: AiMeterService,
    private readonly entitlementService: EntitlementService,
  ) {}

  async run<S extends AiSchema>(
    options: AiGatewayRunOptions & { schema: S },
  ): Promise<AiGatewayObjectResult<InferSchemaOutput<S>>>;
  async run(options: AiGatewayRunOptions): Promise<AiGatewayTextResult>;
  async run(
    options: AiGatewayRunOptions & { schema?: AiSchema },
  ): Promise<AiGatewayObjectResult<unknown> | AiGatewayTextResult> {
    const feature = await this.repository.findFeatureWithProvider(options.feature);
    if (!feature || !feature.featureEnabled || !feature.providerEnabled) {
      throw new ServiceUnavailableException({
        statusCode: 503,
        message: 'AI feature unavailable',
        code: 'AI_UNAVAILABLE',
      });
    }

    const limits = await this.entitlementService.getLimits(options.tenantId);
    const maxOutputTokens = options.maxOutputTokens ?? feature.maxOutputTokens;
    const reservedTokens = Math.max(1, maxOutputTokens ?? DEFAULT_RESERVED_OUTPUT_TOKENS);
    const reservation = await this.meter.reserveCall({
      tenantId: options.tenantId,
      feature: feature.featureCode,
      maxTokens: limits.aiMonthlyTokens,
      maxCalls: limits.aiMonthlyCalls,
      reservedTokens,
    });
    if (reservation.deniedResource) {
      await this.meter.recordQuotaDenied({
        tenantId: options.tenantId,
        userId: options.userId ?? null,
        feature: feature.featureCode,
        provider: feature.providerKind,
        model: feature.model,
        requestId: options.requestId ?? null,
      });
      throw quotaExceeded(reservation.deniedResource);
    }

    let accumulated: AiUsageAmounts = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
    const onUsage = (event: AiUsageEvent): void => {
      accumulated = addUsage(accumulated, event.usage);
    };
    const callOptions: AiCallOptions = {
      model: feature.featureCode,
      label: feature.featureCode,
      ...(options.instructions !== undefined ? { instructions: options.instructions } : {}),
      ...(options.prompt !== undefined ? { prompt: options.prompt } : {}),
      ...(options.messages !== undefined ? { messages: options.messages } : {}),
      timeout: feature.timeoutMs,
      ...(maxOutputTokens !== null && maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
      onUsage,
    };

    const startedAt = Date.now();
    try {
      const result = options.schema
        ? await this.ai.generateObject({
            ...callOptions,
            schema: options.schema,
            ...(options.schemaName !== undefined ? { schemaName: options.schemaName } : {}),
            ...(options.schemaDescription !== undefined ? { schemaDescription: options.schemaDescription } : {}),
          })
        : await this.ai.generateText(callOptions);
      const latencyMs = Date.now() - startedAt;
      const usage = normalizeUsage(result.usage);
      await this.meter.reconcileRun({
        tenantId: options.tenantId,
        userId: options.userId ?? null,
        feature: feature.featureCode,
        provider: feature.providerKind,
        model: feature.model,
        status: 'ok',
        period: reservation.period,
        reservedTokens,
        usage,
        latencyMs,
        requestId: options.requestId ?? null,
      });
      const base: AiGatewayTextResult = {
        text: result.text,
        feature: feature.featureCode,
        provider: feature.providerKind,
        model: feature.model,
        latencyMs,
        usage,
        ...(result.cost !== undefined ? { cost: result.cost } : {}),
      };
      return options.schema
        ? { ...base, object: (result as unknown as { object: unknown }).object }
        : base;
    } catch (error) {
      const latencyMs = Date.now() - startedAt;
      const mapped = this.mapError(error);
      const usage =
        error instanceof AiBudgetExceededError ? normalizeUsage(error.usage) : accumulated;
      await this.meter.reconcileRun({
        tenantId: options.tenantId,
        userId: options.userId ?? null,
        feature: feature.featureCode,
        provider: feature.providerKind,
        model: feature.model,
        status: 'error',
        period: reservation.period,
        reservedTokens,
        usage,
        latencyMs,
        requestId: options.requestId ?? null,
        errorCode: mapped.errorCode,
      });
      throw mapped.exception;
    }
  }

  /** Maps `@nestjs/ai` errors to HTTP errors without leaking provider messages or credentials. */
  private mapError(error: unknown): MappedAiError {
    if (error instanceof AiModelError) {
      return {
        errorCode: 'ai_model_error',
        exception: new ServiceUnavailableException({
          statusCode: 503,
          message: 'AI model unavailable',
          code: 'AI_MODEL_UNAVAILABLE',
        }),
      };
    }
    if (error instanceof AiConfigurationError) {
      return {
        errorCode: 'ai_configuration',
        exception: new ServiceUnavailableException({
          statusCode: 503,
          message: 'AI feature is not loaded; check the AI provider and feature configuration',
          code: 'AI_UNAVAILABLE',
        }),
      };
    }
    if (error instanceof AiBudgetExceededError) {
      return {
        errorCode: 'ai_budget_exceeded',
        exception: new UnprocessableEntityException({
          statusCode: 422,
          message: 'AI call budget exceeded',
          code: 'AI_BUDGET_EXCEEDED',
        }),
      };
    }
    if (error instanceof AiOutputError) {
      return {
        errorCode: 'ai_output_invalid',
        exception: new UnprocessableEntityException({
          statusCode: 422,
          message: 'AI output is invalid',
          code: 'AI_OUTPUT_INVALID',
        }),
      };
    }
    if (error instanceof HttpException) {
      return { errorCode: 'ai_error', exception: error };
    }
    return {
      errorCode: 'ai_error',
      exception: new BadGatewayException({
        statusCode: 502,
        message: 'AI call failed',
        code: 'AI_CALL_FAILED',
      }),
    };
  }
}