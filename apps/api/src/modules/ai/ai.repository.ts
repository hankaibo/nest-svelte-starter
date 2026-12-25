import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, lt, sql } from 'drizzle-orm';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DbExecutor, DrizzleDb } from '@core/database/database.js';
import {
  aiFeatures,
  aiProviders,
  aiUsageCounters,
  aiUsageEvents,
  type AiFeatureRow,
  type AiProviderRow,
  type AiUsageEventRow,
} from '@core/database/schema/index.js';

export interface RegistryFeatureRow {
  code: string;
  model: string;
  maxOutputTokens: number | null;
  timeoutMs: number;
  providerName: string;
  providerKind: string;
  providerBaseUrl: string;
  apiKeyCiphertext: string;
}

export interface FeatureWithProvider {
  featureCode: string;
  model: string;
  maxOutputTokens: number | null;
  timeoutMs: number;
  featureEnabled: boolean;
  providerId: string;
  providerName: string;
  providerKind: string;
  providerEnabled: boolean;
}

export interface UsageEventValues {
  tenantId: string;
  userId: string | null;
  feature: string;
  provider: string | null;
  model: string | null;
  status: string;
  reservedTokens: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  latencyMs: number | null;
  requestId: string | null;
  errorCode: string | null;
}

export interface MonthUsage {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface InsertProviderValues {
  name: string;
  kind: string;
  baseUrl: string;
  apiKeyCiphertext: string;
  apiKeyLast4: string | null;
  enabled: boolean;
}

export type UpdateProviderValues = Partial<InsertProviderValues>;

export interface UpsertFeatureValues {
  providerId: string;
  model: string;
  maxOutputTokens: number | null;
  timeoutMs: number;
  enabled: boolean;
}

@Injectable()
export class AiRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDb) {}

  async findEnabledFeaturesForRegistry(): Promise<RegistryFeatureRow[]> {
    return this.db
      .select({
        code: aiFeatures.code,
        model: aiFeatures.model,
        maxOutputTokens: aiFeatures.maxOutputTokens,
        timeoutMs: aiFeatures.timeoutMs,
        providerName: aiProviders.name,
        providerKind: aiProviders.kind,
        providerBaseUrl: aiProviders.baseUrl,
        apiKeyCiphertext: aiProviders.apiKeyCiphertext,
      })
      .from(aiFeatures)
      .innerJoin(aiProviders, eq(aiFeatures.providerId, aiProviders.id))
      .where(and(eq(aiFeatures.enabled, true), eq(aiProviders.enabled, true)))
      .orderBy(asc(aiFeatures.code));
  }

  async findFeatureWithProvider(code: string): Promise<FeatureWithProvider | null> {
    const [row] = await this.db
      .select({
        featureCode: aiFeatures.code,
        model: aiFeatures.model,
        maxOutputTokens: aiFeatures.maxOutputTokens,
        timeoutMs: aiFeatures.timeoutMs,
        featureEnabled: aiFeatures.enabled,
        providerId: aiFeatures.providerId,
        providerName: aiProviders.name,
        providerKind: aiProviders.kind,
        providerEnabled: aiProviders.enabled,
      })
      .from(aiFeatures)
      .innerJoin(aiProviders, eq(aiFeatures.providerId, aiProviders.id))
      .where(eq(aiFeatures.code, code))
      .limit(1);
    return row ?? null;
  }

  async listProviders(): Promise<AiProviderRow[]> {
    return this.db.select().from(aiProviders).orderBy(asc(aiProviders.createdAt), asc(aiProviders.id));
  }

  async findProviderById(id: string): Promise<AiProviderRow | null> {
    const [row] = await this.db.select().from(aiProviders).where(eq(aiProviders.id, id)).limit(1);
    return row ?? null;
  }

  async insertProvider(values: InsertProviderValues): Promise<AiProviderRow> {
    const [row] = await this.db.insert(aiProviders).values(values).returning();
    return row!;
  }

  async updateProvider(id: string, values: UpdateProviderValues): Promise<AiProviderRow | null> {
    const [row] = await this.db
      .update(aiProviders)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(aiProviders.id, id))
      .returning();
    return row ?? null;
  }

  async listFeatures(): Promise<AiFeatureRow[]> {
    return this.db.select().from(aiFeatures).orderBy(asc(aiFeatures.code));
  }

  async findFirstFeatureByProvider(providerId: string): Promise<AiFeatureRow | null> {
    const [row] = await this.db
      .select()
      .from(aiFeatures)
      .where(eq(aiFeatures.providerId, providerId))
      .orderBy(asc(aiFeatures.code))
      .limit(1);
    return row ?? null;
  }

  async upsertFeature(code: string, values: UpsertFeatureValues): Promise<AiFeatureRow> {
    const now = new Date();
    const [row] = await this.db
      .insert(aiFeatures)
      .values({ code, ...values, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({
        target: aiFeatures.code,
        set: {
          providerId: values.providerId,
          model: values.model,
          maxOutputTokens: values.maxOutputTokens,
          timeoutMs: values.timeoutMs,
          enabled: values.enabled,
          updatedAt: now,
        },
      })
      .returning();
    return row!;
  }

  async insertUsageEvent(conn: DbExecutor, values: UsageEventValues): Promise<AiUsageEventRow> {
    const [row] = await conn.insert(aiUsageEvents).values(values).returning();
    return row!;
  }

  /** Reserves an event row in the same transaction as `reserveCall`, before the provider runs. */
  async insertPendingUsageEvent(
    conn: DbExecutor,
    values: Omit<UsageEventValues, 'status' | 'inputTokens' | 'outputTokens' | 'totalTokens' | 'latencyMs' | 'errorCode'>,
  ): Promise<AiUsageEventRow> {
    const [row] = await conn
      .insert(aiUsageEvents)
      .values({
        ...values,
        status: 'pending',
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        latencyMs: null,
        errorCode: null,
      })
      .returning();
    return row!;
  }

  async findStalePendingUsageEvents(olderThan: Date, limit: number): Promise<AiUsageEventRow[]> {
    return this.db
      .select()
      .from(aiUsageEvents)
      .where(and(eq(aiUsageEvents.status, 'pending'), lt(aiUsageEvents.createdAt, olderThan)))
      .orderBy(asc(aiUsageEvents.createdAt))
      .limit(limit);
  }

  async updateUsageEvent(
    conn: DbExecutor,
    id: string,
    values: {
      status: string;
      inputTokens: number;
      outputTokens: number;
      totalTokens: number;
      latencyMs: number | null;
      errorCode: string | null;
    },
  ): Promise<boolean> {
    const updated = await conn
      .update(aiUsageEvents)
      .set(values)
      .where(and(eq(aiUsageEvents.id, id), eq(aiUsageEvents.status, 'pending')))
      .returning({ id: aiUsageEvents.id });
    return updated.length > 0;
  }

  /**
   * Locks the tenant's monthly total row, checks token/call quotas, then reserves one call and a
   * token budget before the provider is invoked. All concurrent calls for a tenant serialize here,
   * so N parallel requests can never all pass the same stale snapshot.
   */
  async reserveCall(
    conn: DbExecutor,
    input: {
      tenantId: string;
      period: string;
      reservedTokens: number;
      maxTokens: number;
      maxCalls: number;
    },
  ): Promise<{ deniedResource: 'aiTokens' | 'aiCalls' | null }> {
    await conn
      .insert(aiUsageCounters)
      .values({
        tenantId: input.tenantId,
        period: input.period,
        feature: '*',
        calls: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
      })
      .onConflictDoNothing();

    const [row] = await conn
      .select({
        calls: aiUsageCounters.calls,
        totalTokens: aiUsageCounters.totalTokens,
      })
      .from(aiUsageCounters)
      .where(
        and(
          eq(aiUsageCounters.tenantId, input.tenantId),
          eq(aiUsageCounters.period, input.period),
          eq(aiUsageCounters.feature, '*'),
        ),
      )
      .limit(1)
      .for('update');

    const usedCalls = Number(row?.calls ?? 0);
    const usedTokens = Number(row?.totalTokens ?? 0);
    if (usedTokens >= input.maxTokens || usedTokens + input.reservedTokens > input.maxTokens) {
      return { deniedResource: 'aiTokens' };
    }
    if (usedCalls + 1 > input.maxCalls) {
      return { deniedResource: 'aiCalls' };
    }

    await conn
      .update(aiUsageCounters)
      .set({
        calls: sql`${aiUsageCounters.calls} + 1`,
        totalTokens: sql`${aiUsageCounters.totalTokens} + ${input.reservedTokens}`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(aiUsageCounters.tenantId, input.tenantId),
          eq(aiUsageCounters.period, input.period),
          eq(aiUsageCounters.feature, '*'),
        ),
      );
    return { deniedResource: null };
  }

  /**
   * Replaces a reservation with the actual call outcome: the feature row records this call's
   * tokens, while the `'*'` row (call already counted at reservation time) swaps the reserved
   * token budget for actual tokens. A negative delta is clamped at zero.
   */
  async reconcileReservedUsage(
    conn: DbExecutor,
    input: {
      tenantId: string;
      period: string;
      feature: string;
      reservedTokens: number;
      inputTokens: number;
      outputTokens: number;
      totalTokens: number;
    },
  ): Promise<void> {
    await conn.execute(sql`
      INSERT INTO ai_usage_counters (tenant_id, period, feature, calls, input_tokens, output_tokens, total_tokens, updated_at)
      VALUES (${input.tenantId}::uuid, ${input.period}, ${input.feature}, 1, ${input.inputTokens}, ${input.outputTokens}, ${input.totalTokens}, now())
      ON CONFLICT (tenant_id, period, feature) DO UPDATE SET
        calls = ai_usage_counters.calls + 1,
        input_tokens = ai_usage_counters.input_tokens + EXCLUDED.input_tokens,
        output_tokens = ai_usage_counters.output_tokens + EXCLUDED.output_tokens,
        total_tokens = ai_usage_counters.total_tokens + EXCLUDED.total_tokens,
        updated_at = now()
    `);
    const totalDelta = input.totalTokens - input.reservedTokens;
    await conn
      .update(aiUsageCounters)
      .set({
        inputTokens: sql`${aiUsageCounters.inputTokens} + ${input.inputTokens}`,
        outputTokens: sql`${aiUsageCounters.outputTokens} + ${input.outputTokens}`,
        totalTokens: sql`GREATEST(0, ${aiUsageCounters.totalTokens} + ${totalDelta})`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(aiUsageCounters.tenantId, input.tenantId),
          eq(aiUsageCounters.period, input.period),
          eq(aiUsageCounters.feature, '*'),
        ),
      );
  }

  /**
   * Releases a reservation whose reconciliation never landed: removes the reserved tokens from
   * the `'*'` row and records one feature call with zero tokens (actual usage is unknown).
   */
  async releaseStaleReservation(
    conn: DbExecutor,
    input: {
      tenantId: string;
      period: string;
      feature: string;
      reservedTokens: number;
    },
  ): Promise<void> {
    await conn
      .update(aiUsageCounters)
      .set({
        totalTokens: sql`GREATEST(0, ${aiUsageCounters.totalTokens} - ${input.reservedTokens})`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(aiUsageCounters.tenantId, input.tenantId),
          eq(aiUsageCounters.period, input.period),
          eq(aiUsageCounters.feature, '*'),
        ),
      );
    await conn
      .insert(aiUsageCounters)
      .values({
        tenantId: input.tenantId,
        period: input.period,
        feature: input.feature,
        calls: 1,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
      })
      .onConflictDoUpdate({
        target: [aiUsageCounters.tenantId, aiUsageCounters.period, aiUsageCounters.feature],
        set: {
          calls: sql`${aiUsageCounters.calls} + 1`,
          updatedAt: new Date(),
        },
      });
  }

  async findMonthUsage(tenantId: string, period: string, conn: DbExecutor = this.db): Promise<MonthUsage> {
    const [row] = await conn
      .select({
        calls: aiUsageCounters.calls,
        inputTokens: aiUsageCounters.inputTokens,
        outputTokens: aiUsageCounters.outputTokens,
        totalTokens: aiUsageCounters.totalTokens,
      })
      .from(aiUsageCounters)
      .where(
        and(
          eq(aiUsageCounters.tenantId, tenantId),
          eq(aiUsageCounters.period, period),
          eq(aiUsageCounters.feature, '*'),
        ),
      )
      .limit(1);
    return {
      calls: Number(row?.calls ?? 0),
      inputTokens: Number(row?.inputTokens ?? 0),
      outputTokens: Number(row?.outputTokens ?? 0),
      totalTokens: Number(row?.totalTokens ?? 0),
    };
  }

  async listRecentUsageEvents(tenantId: string, limit = 20): Promise<AiUsageEventRow[]> {
    return this.db
      .select()
      .from(aiUsageEvents)
      .where(eq(aiUsageEvents.tenantId, tenantId))
      .orderBy(desc(aiUsageEvents.createdAt))
      .limit(limit);
  }
}