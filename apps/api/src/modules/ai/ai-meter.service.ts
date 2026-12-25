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
  userId: string | null;
  feature: string;
  provider: string | null;
  model: string | null;
  requestId: string | null;
  maxTokens: number;
  maxCalls: number;
  /** Worst-case token budget (estimated input + output budget) held while the call is in flight. */
  reservedTokens: number;
}

export interface ReserveAiCallResult {
  period: string;
  reservationId: string | null;
  deniedResource: 'aiTokens' | 'aiCalls' | null;
}

export interface ReconcileAiRunInput {
  reservationId: string;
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
 * - `reserveCall` atomically locks the tenant total row, checks quotas, reserves one call plus a
 *   token budget and writes a `pending` usage event in the same transaction.
 * - `reconcileRun` settles that pending event and replaces the reservation with actual tokens in
 *   one transaction. If reconciliation fails the `pending` row remains, so
 *   `finalizeStaleReservations` can release the leftover reservation and mark the event `error`.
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
    const outcome = await this.db.transaction(async (tx) => {
      const reserved = await this.repository.reserveCall(tx, {
        tenantId: input.tenantId,
        period,
        reservedTokens: input.reservedTokens,
        maxTokens: input.maxTokens,
        maxCalls: input.maxCalls,
      });
      if (reserved.deniedResource) {
        return { deniedResource: reserved.deniedResource, reservationId: null };
      }
      const event = await this.repository.insertPendingUsageEvent(tx, {
        tenantId: input.tenantId,
        userId: input.userId,
        feature: input.feature,
        provider: input.provider,
        model: input.model,
        reservedTokens: input.reservedTokens,
        requestId: input.requestId,
      });
      return { deniedResource: null, reservationId: event.id };
    });
    return { period, ...outcome };
  }

  async reconcileRun(input: ReconcileAiRunInput): Promise<void> {
    const inputTokens = nonNegativeInt(input.usage?.inputTokens);
    const outputTokens = nonNegativeInt(input.usage?.outputTokens);
    const totalTokens = nonNegativeInt(input.usage?.totalTokens) || inputTokens + outputTokens;

    try {
      await this.db.transaction(async (tx) => {
        const updated = await this.repository.updateUsageEvent(tx, input.reservationId, {
          status: input.status,
          inputTokens,
          outputTokens,
          totalTokens,
          latencyMs:
            input.latencyMs === undefined || input.latencyMs === null
              ? null
              : nonNegativeInt(input.latencyMs),
          errorCode: input.errorCode ?? null,
        });
        if (!updated) {
          throw new Error('AI reservation missing or already reconciled');
        }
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

  /**
   * Releases reservations left `pending` past the cutoff (process crash after reserve, or a
   * failed reconciliation). The pending row is the replayable record; settling it and adjusting
   * counters happen in one transaction and only when the row is still `pending`.
   */
  async finalizeStaleReservations(olderThan: Date, limit = 100): Promise<number> {
    const stale = await this.repository.findStalePendingUsageEvents(olderThan, limit);
    let released = 0;
    for (const event of stale) {
      try {
        const settled = await this.db.transaction(async (tx) => {
          const updated = await this.repository.updateUsageEvent(tx, event.id, {
            status: 'error',
            inputTokens: 0,
            outputTokens: 0,
            totalTokens: 0,
            latencyMs: null,
            errorCode: 'reconcile_timeout',
          });
          if (!updated) {
            return false;
          }
          await this.repository.releaseStaleReservation(tx, {
            tenantId: event.tenantId,
            period: aiPeriodOf(event.createdAt),
            feature: event.feature,
            reservedTokens: event.reservedTokens,
          });
          return true;
        });
        if (settled) {
          released += 1;
        }
      } catch (error) {
        this.logger.error(
          `Failed to release stale AI reservation (event=${event.id}, tenant=${event.tenantId}): ${
            error instanceof Error ? error.message : 'unknown error'
          }`,
        );
      }
    }
    return released;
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
          reservedTokens: 0,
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
