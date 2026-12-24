import { Inject, Injectable, Logger } from '@nestjs/common';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DrizzleDb } from '@core/database/database.js';
import { aiPeriodOf } from '@modules/entitlements/entitlement-quota.js';
import { AiRepository } from './ai.repository.js';

export const AI_USAGE_STATUSES = ['ok', 'error', 'quota_denied'] as const;
export type AiUsageStatus = (typeof AI_USAGE_STATUSES)[number];

export interface AiUsageAmounts {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface RecordAiRunInput {
  tenantId: string;
  userId: string | null;
  feature: string;
  provider: string | null;
  model: string | null;
  status: AiUsageStatus;
  usage?: Partial<AiUsageAmounts>;
  latencyMs?: number | null;
  requestId?: string | null;
  errorCode?: string | null;
}

const nonNegativeInt = (value: number | undefined): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;

/**
 * Append-only `ai_usage_events` plus monthly `ai_usage_counters` (feature + `'*'` rows) in
 * one transaction. Recording failures are logged and never fail the business call; quota-denied
 * attempts are logged as events but do not consume calls/tokens.
 */
@Injectable()
export class AiMeterService {
  private readonly logger = new Logger(AiMeterService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly repository: AiRepository,
  ) {}

  async recordRun(input: RecordAiRunInput): Promise<void> {
    const inputTokens = nonNegativeInt(input.usage?.inputTokens);
    const outputTokens = nonNegativeInt(input.usage?.outputTokens);
    const totalTokens = nonNegativeInt(input.usage?.totalTokens) || inputTokens + outputTokens;
    const period = aiPeriodOf(new Date());

    try {
      await this.db.transaction(async (tx) => {
        await this.repository.insertUsageEvent(tx, {
          tenantId: input.tenantId,
          userId: input.userId,
          feature: input.feature,
          provider: input.provider,
          model: input.model,
          status: input.status,
          inputTokens,
          outputTokens,
          totalTokens,
          latencyMs: input.latencyMs === undefined || input.latencyMs === null ? null : nonNegativeInt(input.latencyMs),
          requestId: input.requestId ?? null,
          errorCode: input.errorCode ?? null,
        });
        if (input.status !== 'quota_denied') {
          await this.repository.addUsageCounters(tx, {
            tenantId: input.tenantId,
            period,
            feature: input.feature,
            calls: 1,
            inputTokens,
            outputTokens,
            totalTokens,
          });
        }
      });
    } catch (error) {
      this.logger.error(
        `Failed to record AI usage (tenant=${input.tenantId}, feature=${input.feature}, status=${input.status}): ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }
}