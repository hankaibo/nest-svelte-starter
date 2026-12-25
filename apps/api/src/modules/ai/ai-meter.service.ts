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

export interface ReserveAiCallInput {
  tenantId: string;
  feature: string;
  maxTokens: number;
  maxCalls: number;
  /** Worst-case token budget held while the provider call is in flight. */
  reservedTokens: number;
}

export interface ReserveAiCallResult {
  period: string;
  deniedResource: 'aiTokens' | 'aiCalls' | null;
}

export interface ReconcileAiRunInput {
  tenantId: string;
  userId: string | null;
  feature: string;
  provider: string | null;
  model: string | null;
  status: Exclude<AiUsageStatus, 'quota_denied'>;
  period: string;
  reservedTokens: number;
  usage?: Partial<AiUsageAmounts>;
  latencyMs?: number | null;
  requestId?: string | null;
  errorCode?: string | null;
}

export interface RecordQuotaDeniedInput {
  tenantId: string;
  userId: string | null;
  feature: string;
  provider: string | null;
  model: string | null;
  requestId?: string | null;
}

const nonNegativeInt = (value: number | undefined): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;

/**
 * Monthly AI quota ledger:
 * - `reserveCall` atomically locks the tenant total row, checks quotas and reserves one call plus
 *   a token budget before the provider call, so concurrent requests cannot all pass a stale check.
 * - `reconcileRun` inserts the usage event and replaces the reservation with actual tokens in one
 *   transaction. If reconciliation fails, the reservation stays booked (fail-safe over-count).
 * - `recordQuotaDenied` writes the audit event only and does not consume calls/tokens.
 */
@Injectable()
export class AiMeterService {
  private readonly logger = new Logger(AiMeterService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly repository: AiRepository,
  ) {}

  async reserveCall(input: ReserveAiCallInput): Promise<ReserveAiCallResult> {
    const period = aiPeriodOf(new Date());
    const outcome = await this.db.transaction(async (tx) =>
      this.repository.reserveCall(tx, {
        tenantId: input.tenantId,
        period,
        reservedTokens: input.reservedTokens,
        maxTokens: input.maxTokens,
        maxCalls: input.maxCalls,
      }),
    );
    return { period, deniedResource: outcome.deniedResource };
  }

  async reconcileRun(input: ReconcileAiRunInput): Promise<void> {
    const inputTokens = nonNegativeInt(input.usage?.inputTokens);
    const outputTokens = nonNegativeInt(input.usage?.outputTokens);
    const totalTokens = nonNegativeInt(input.usage?.totalTokens) || inputTokens + outputTokens;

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
          latencyMs:
            input.latencyMs === undefined || input.latencyMs === null
              ? null
              : nonNegativeInt(input.latencyMs),
          requestId: input.requestId ?? null,
          errorCode: input.errorCode ?? null,
        });
        await this.repository.reconcileReservedUsage(tx, {
          tenantId: input.tenantId,
          period: input.period,
          feature: input.feature,
          reservedTokens: input.reservedTokens,
          inputTokens,
          outputTokens,
          totalTokens,
        });
      });
    } catch (error) {
      this.logger.error(
        `Failed to reconcile AI usage (tenant=${input.tenantId}, feature=${input.feature}, status=${input.status}): ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }

  async recordQuotaDenied(input: RecordQuotaDeniedInput): Promise<void> {
    try {
      await this.db.transaction(async (tx) => {
        await this.repository.insertUsageEvent(tx, {
          tenantId: input.tenantId,
          userId: input.userId,
          feature: input.feature,
          provider: input.provider,
          model: input.model,
          status: 'quota_denied',
          inputTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          latencyMs: 0,
          requestId: input.requestId ?? null,
          errorCode: 'quota_exceeded',
        });
      });
    } catch (error) {
      this.logger.error(
        `Failed to record AI quota denial (tenant=${input.tenantId}, feature=${input.feature}): ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }
}
