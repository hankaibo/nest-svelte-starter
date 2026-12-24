import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  AppleEnvironment,
  AppleProductList,
  AppleRestoreInput,
  AppleRestoreResult,
  AppleSubscription,
  AppleSubscriptionView,
  AppleSyncInput,
  AppleSyncResult,
  SubscriptionStatus,
} from '@starter/contracts';
import { DEFAULT_PLANS, SUBSCRIPTION_STATUS_VALUES } from '@starter/contracts';
import type { AppConfig } from '@core/config/app-config.type.js';
import type { DbExecutor, DrizzleDb } from '@core/database/database.js';
import { DRIZZLE } from '@core/database/database.module.js';
import { type AppleSubscriptionRow, type TenantRow } from '@core/database/schema/index.js';
import { audit } from '@modules/audit/audit.js';
import { AppleJwsVerifier, type VerifiedAppleTransaction } from './apple-jws.verifier.js';
import { AppleServerApiClient } from './apple-server-api.client.js';
import { BillingRepository } from './billing.repository.js';
import { grantsAccess, shouldApplyIncomingState, statusFromTransaction } from './subscription-state.js';

export interface BillingAuditActor {
  actorId: string | null;
  actorType: 'user' | 'system';
}

const SYSTEM_ACTOR: BillingAuditActor = { actorId: null, actorType: 'system' };

const asSubscriptionStatus = (value: string): SubscriptionStatus =>
  (SUBSCRIPTION_STATUS_VALUES as readonly string[]).includes(value)
    ? (value as SubscriptionStatus)
    : 'expired';

export const toAppleSubscription = (row: AppleSubscriptionRow): AppleSubscription => ({
  id: row.id,
  tenantId: row.tenantId,
  originalTransactionId: row.originalTransactionId,
  lastTransactionId: row.lastTransactionId,
  productId: row.productId,
  plan: row.plan,
  status: asSubscriptionStatus(row.status),
  environment: row.environment as AppleEnvironment,
  appAccountToken: row.appAccountToken ?? null,
  autoRenewStatus: row.autoRenewStatus,
  expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
  gracePeriodExpiresAt: row.gracePeriodExpiresAt ? row.gracePeriodExpiresAt.toISOString() : null,
  signedDate: row.signedDate ? row.signedDate.toISOString() : null,
  lastVerifiedAt: row.lastVerifiedAt.toISOString(),
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

export interface ApplySubscriptionParams {
  conn: DbExecutor;
  /** Tenant this event belongs to. For client calls this is the caller's `:tenantId`. */
  tenantId: string;
  transaction: VerifiedAppleTransaction;
  status: SubscriptionStatus;
  planCode: string;
  autoRenewStatus?: boolean;
  gracePeriodExpiresAt: Date | null;
  /** Outer notification `signedDate` or transaction `signedDate` used for ordering. */
  signedDate: Date | null;
  /** Allow an expired/revoked chain owned by another tenant to move to `tenantId`. */
  allowRebind: boolean;
  /** Client-initiated sync/restore verifies receipt `appAccountToken` matches the tenant. */
  enforceAppAccountToken: boolean;
  /** Allow applying when `signedDate` equals stored `signedDate` (idempotent client refresh). */
  allowEqualSignedDate: boolean;
  actor: BillingAuditActor;
  source: 'client_sync' | 'client_restore' | 'apple_notification' | 'reconciliation';
}

export interface ApplySubscriptionOutcome {
  row: AppleSubscriptionRow;
  tenant: TenantRow;
  updated: boolean;
  planChanged: boolean;
}

/**
 * Core subscription state service. Sync, restore, App Store Server Notifications and
 * scheduled reconciliation all converge on `applySubscription` + `recomputeTenantPlan`,
 * so entitlement rules never diverge between entry points.
 */
@Injectable()
export class BillingService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly configService: ConfigService<{ app: AppConfig }, true>,
    private readonly repository: BillingRepository,
    private readonly verifier: AppleJwsVerifier,
    private readonly serverApi: AppleServerApiClient,
  ) {}

  get config(): AppConfig['billing'] {
    return this.configService.get('app.billing', { infer: true });
  }

  assertEnabled(): void {
    if (!this.config.enabled) {
      throw new ServiceUnavailableException({
        statusCode: 503,
        message: 'Apple IAP 订阅功能未启用',
        code: 'APPLE_IAP_DISABLED',
      });
    }
  }

  listProductMappings(): AppleProductList {
    return {
      products: Object.entries(this.config.productPlanMap)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([productId, plan]) => ({ productId, plan })),
    };
  }

  resolveMappedPlan(productId: string): string {
    const mapped = this.config.productPlanMap[productId];
    if (!mapped) {
      throw new UnprocessableEntityException({
        statusCode: 422,
        message: `商品 ${productId} 未在 APPLE_PRODUCT_PLAN_MAP 中配置映射`,
        code: 'APPLE_PRODUCT_UNMAPPED',
      });
    }
    return mapped;
  }

  async getTenantSubscriptionView(tenantId: string): Promise<AppleSubscriptionView> {
    return this.db.transaction(async (conn) => {
      const tenant = await this.repository.findTenant(conn, tenantId);
      if (!tenant) throw new NotFoundException('Tenant not found');
      const rows = await this.repository.listSubscriptionsByTenant(conn, tenantId);
      return {
        subscription: rows[0] ? toAppleSubscription(rows[0]) : null,
        subscriptions: rows.map(toAppleSubscription),
        plan: tenant.plan,
        planSource: tenant.planSource as AppleSubscriptionView['planSource'],
      };
    });
  }

  async getAdminSubscriptionView(tenantId: string): Promise<AppleSubscriptionView> {
    const exists = await this.repository.findTenant(this.db, tenantId);
    if (!exists) throw new NotFoundException('Tenant not found');
    return this.getTenantSubscriptionView(tenantId);
  }

  /**
   * Client purchase sync: verifies the StoreKit 2 transaction JWS, maps productId -> plan,
   * cross-checks App Store Server API status when configured, binds chain to the tenant.
   */
  async sync(userId: string, tenantId: string, input: AppleSyncInput): Promise<AppleSyncResult> {
    return this.syncOrRestore(userId, tenantId, input, 'client_sync');
  }

  /**
   * Restore purchases: verifies a current-entitlement JWS (after iOS `AppStore.sync()`),
   * binds it to the tenant and recomputes entitlements. `restored` reflects whether paid
   * access is active after applying (false for expired/revoked receipts).
   */
  async restore(userId: string, tenantId: string, input: AppleRestoreInput): Promise<AppleRestoreResult> {
    const result = await this.syncOrRestore(userId, tenantId, input, 'client_restore');
    return {
      restored: grantsAccess({
        status: result.subscription.status,
        expiresAt: result.subscription.expiresAt ? new Date(result.subscription.expiresAt) : null,
        gracePeriodExpiresAt: result.subscription.gracePeriodExpiresAt
          ? new Date(result.subscription.gracePeriodExpiresAt)
          : null,
      }),
      subscription: result.subscription,
      plan: result.plan,
      planSource: result.planSource,
    };
  }

  private async syncOrRestore(
    userId: string,
    tenantId: string,
    input: { receipt: string },
    source: 'client_sync' | 'client_restore',
  ): Promise<AppleSyncResult> {
    this.assertEnabled();
    const localTx = this.verifier.verifyTransaction(input.receipt);
    const planCode = this.resolveMappedPlan(localTx.productId);
    if (localTx.appAccountToken && localTx.appAccountToken.toLowerCase() !== tenantId.toLowerCase()) {
      throw new UnprocessableEntityException({
        statusCode: 422,
        message: '交易 appAccountToken 与当前租户不匹配',
        code: 'APPLE_APP_ACCOUNT_TOKEN_MISMATCH',
      });
    }

    // Optional authoritative cross-check: catches refunds / billing retry states the local JWS omits.
    const authoritative = await this.serverApi.getSubscriptionStatusSafe(localTx.originalTransactionId);
    const tx: VerifiedAppleTransaction =
      authoritative && authoritative.status !== null ? authoritative.transaction : localTx;
    const status: SubscriptionStatus =
      authoritative?.status ??
      statusFromTransaction({
        expiresAt: tx.expiresAt,
        revocationDate: tx.revocationDate,
      });

    return this.db.transaction(async (conn) => {
      const planRow = await this.repository.findPlan(planCode, conn);
      if (!planRow || !planRow.active) {
        throw new UnprocessableEntityException({
          statusCode: 422,
          message: `映射套餐 ${planCode} 不存在或未启用`,
          code: 'APPLE_PRODUCT_PLAN_INACTIVE',
        });
      }

      const outcome = await this.applySubscription(conn, {
        conn,
        tenantId,
        transaction: tx,
        status,
        planCode,
        autoRenewStatus: authoritative ? (authoritative.autoRenewStatus ?? undefined) : undefined,
        gracePeriodExpiresAt: authoritative?.gracePeriodExpiresAt ?? localTx.gracePeriodExpiresAt ?? null,
        signedDate: tx.signedDate,
        allowRebind: true,
        enforceAppAccountToken: true,
        allowEqualSignedDate: true,
        actor: { actorId: userId, actorType: 'user' },
        source,
      });
      return {
        subscription: toAppleSubscription(outcome.row),
        plan: outcome.tenant.plan,
        planSource: outcome.tenant.planSource as AppleSyncResult['planSource'],
        updated: outcome.updated,
      };
    });
  }

  /**
   * Applies a verified state onto a chain bound to `params.tenantId` (or binds an unclaimed chain).
   * Never rebinds an active subscription to a different tenant. Must run inside a transaction.
   */
  async applySubscription(
    conn: DbExecutor,
    params: ApplySubscriptionParams,
  ): Promise<ApplySubscriptionOutcome> {
    const tx = params.transaction;
    const peek = await this.repository.findSubscriptionByOriginalTx(conn, tx.originalTransactionId);
    const tenantIds = [params.tenantId, peek?.tenantId].filter((id): id is string => Boolean(id));
    const lockedTenants = await this.repository.lockTenants(conn, tenantIds);
    const targetTenant = lockedTenants.find((row) => row.id === params.tenantId);
    if (!targetTenant) throw new NotFoundException('Tenant not found');

    const existing = await this.repository.findSubscriptionByOriginalTx(conn, tx.originalTransactionId, true);
    const now = new Date();
    let reboundFromTenantId: string | null = null;

    if (existing && existing.tenantId !== params.tenantId) {
      if (!params.allowRebind || grantsAccess(existing, now)) {
        throw new ConflictException({
          statusCode: 409,
          message: '该 Apple 订阅已绑定到其他有效租户',
          code: 'APPLE_SUBSCRIPTION_BOUND_TO_OTHER_TENANT',
        });
      }
      // Expired / revoked chains may be claimed by a new tenant (e.g. account recreated).
      reboundFromTenantId = existing.tenantId;
    }

    if (
      params.enforceAppAccountToken &&
      tx.appAccountToken &&
      tx.appAccountToken.toLowerCase() !== params.tenantId.toLowerCase()
    ) {
      throw new UnprocessableEntityException({
        statusCode: 422,
        message: '交易 appAccountToken 与当前租户不匹配',
        code: 'APPLE_APP_ACCOUNT_TOKEN_MISMATCH',
      });
    }

    const applyState =
      !existing ||
      shouldApplyIncomingState(
        {
          signedDate: existing.signedDate,
          lastTransactionId: existing.lastTransactionId,
          expiresAt: existing.expiresAt,
        },
        {
          signedDate: params.signedDate,
          lastTransactionId: tx.transactionId,
          expiresAt: tx.expiresAt,
        },
        { allowEqual: params.allowEqualSignedDate },
      );

    let row: AppleSubscriptionRow;
    const values = {
      tenantId: params.tenantId,
      originalTransactionId: tx.originalTransactionId,
      lastTransactionId: tx.transactionId,
      productId: tx.productId,
      plan: params.planCode,
      status: params.status,
      environment: tx.environment,
      appAccountToken:
        tx.appAccountToken ?? (reboundFromTenantId ? null : (existing?.appAccountToken ?? null)),
      autoRenewStatus: params.autoRenewStatus ?? existing?.autoRenewStatus ?? true,
      expiresAt: tx.expiresAt,
      gracePeriodExpiresAt: params.gracePeriodExpiresAt,
      signedDate: params.signedDate ?? existing?.signedDate ?? null,
      lastVerifiedAt: now,
    };

    if (!existing) {
      row = await this.repository.insertSubscription(conn, values);
    } else if (applyState || reboundFromTenantId) {
      row = await this.repository.updateSubscription(conn, existing.id, values);
    } else {
      await this.repository.touchSubscriptionVerified(conn, existing.id, now);
      row = { ...existing, lastVerifiedAt: now };
    }

    if (reboundFromTenantId) {
      await this.recomputeTenantPlan(conn, reboundFromTenantId, SYSTEM_ACTOR, 'apple_rebind');
      await audit(conn, {
        tenantId: reboundFromTenantId,
        actorId: params.actor.actorId,
        actorType: params.actor.actorType,
        action: 'tenant.subscription_updated',
        data: {
          originalTransactionId: tx.originalTransactionId,
          event: 'unbound',
          reboundToTenantId: params.tenantId,
          source: params.source,
        },
      });
    }

    const { tenant: updatedTenant, planChanged } = await this.recomputeTenantPlan(
      conn,
      params.tenantId,
      params.actor,
      params.source,
    );

    const stateChanged =
      !existing ||
      (applyState &&
        (existing.status !== params.status ||
          existing.productId !== tx.productId ||
          existing.plan !== params.planCode ||
          existing.tenantId !== params.tenantId ||
          existing.expiresAt?.getTime() !== tx.expiresAt?.getTime() ||
          existing.gracePeriodExpiresAt?.getTime() !== params.gracePeriodExpiresAt?.getTime() ||
          (params.autoRenewStatus !== undefined && existing.autoRenewStatus !== params.autoRenewStatus)));

    if (!existing || stateChanged || reboundFromTenantId) {
      await audit(conn, {
        tenantId: params.tenantId,
        actorId: params.actor.actorId,
        actorType: params.actor.actorType,
        action: 'tenant.subscription_updated',
        data: {
          originalTransactionId: tx.originalTransactionId,
          productId: tx.productId,
          fromStatus: existing?.status ?? null,
          toStatus: params.status,
          plan: params.planCode,
          source: params.source,
        },
      });
    }

    return {
      row,
      tenant: updatedTenant,
      updated: stateChanged || planChanged || Boolean(reboundFromTenantId),
      planChanged,
    };
  }

  /**
   * Recomputes `tenants.plan` from currently valid Apple subscriptions:
   * - `planSource === 'manual'`: admin override is authoritative; Apple events never overwrite it.
   * - Has active/grace-period subscription(s): picks highest mapped plan (max > pro > ...),
   *   sets `plan` + `planSource = 'apple_iap'`.
   * - No valid subscription and current `planSource === 'apple_iap'`: falls back to `free`
   *   and resets `planSource = 'default'`. Existing business data/usage is never deleted.
   */
  async recomputeTenantPlan(
    conn: DbExecutor,
    tenantId: string,
    actor: BillingAuditActor,
    trigger: string,
  ): Promise<{ tenant: TenantRow; planChanged: boolean }> {
    const locked = (await this.repository.lockTenants(conn, [tenantId]))[0];
    if (!locked) throw new NotFoundException('Tenant not found');
    if (locked.planSource === 'manual') return { tenant: locked, planChanged: false };

    const subscriptions = await this.repository.listSubscriptionsByTenant(conn, tenantId);
    const active = subscriptions.filter((row) => grantsAccess(row));
    const rank = (code: string) => DEFAULT_PLANS.findIndex((plan) => plan.code === code);
    active.sort((a, b) => {
      const rankDiff = rank(b.plan) - rank(a.plan);
      if (rankDiff !== 0) return rankDiff;
      return (b.expiresAt?.getTime() ?? 0) - (a.expiresAt?.getTime() ?? 0);
    });

    let nextPlan: string | null = null;
    let nextPlanSource: TenantRow['planSource'] = locked.planSource;
    if (active.length > 0) {
      const candidate = active[0]!;
      const planRow = await this.repository.findPlan(candidate.plan, conn);
      if (planRow?.active) {
        nextPlan = planRow.code;
        nextPlanSource = 'apple_iap';
      }
    } else if (locked.planSource === 'apple_iap') {
      nextPlan = 'free';
      nextPlanSource = 'default';
    }

    if (!nextPlan || (locked.plan === nextPlan && locked.planSource === nextPlanSource)) {
      return { tenant: locked, planChanged: false };
    }

    const updated = await this.repository.setTenantPlan(
      conn,
      tenantId,
      nextPlan,
      nextPlanSource as 'default' | 'apple_iap',
    );
    await audit(conn, {
      tenantId,
      actorId: actor.actorId,
      actorType: actor.actorType,
      action: 'tenant.plan_changed',
      data: {
        from: locked.plan,
        to: nextPlan,
        fromSource: locked.planSource,
        planSource: nextPlanSource,
        trigger,
      },
    });
    return { tenant: updated ?? locked, planChanged: true };
  }

  /** Local-deadline sweep: downgrades `apple_iap` tenants whose subscriptions all expired locally. */
  async sweepLocalExpirations(limit = 200): Promise<number> {
    const tenantIds = await this.repository.listTenantIdsWithApplePlan(this.db, limit);
    let adjusted = 0;
    for (const tenantId of tenantIds) {
      const changed = await this.db.transaction(async (conn) => {
        const result = await this.recomputeTenantPlan(conn, tenantId, SYSTEM_ACTOR, 'local_expiry_sweep');
        return result.planChanged;
      });
      if (changed) adjusted += 1;
    }
    return adjusted;
  }

  /** Reconciliation entry: applies App Store Server API status to an existing chain. */
  async applyAuthoritativeReconcile(
    originalTransactionId: string,
    result: NonNullable<Awaited<ReturnType<AppleServerApiClient['getSubscriptionStatus']>>>,
  ): Promise<boolean> {
    const existing = await this.repository.findSubscriptionByOriginalTx(this.db, originalTransactionId);
    if (!existing) return false;
    const mappedPlan = this.config.productPlanMap[result.transaction.productId] ?? existing.plan;

    return this.db.transaction(async (conn) => {
      const planRow = await this.repository.findPlan(mappedPlan, conn);
      const planCode = planRow?.active ? mappedPlan : existing.plan;
      const currentSigned = existing.signedDate?.getTime() ?? 0;
      const txSigned = result.transaction.signedDate?.getTime() ?? 0;
      const outcome = await this.applySubscription(conn, {
        conn,
        tenantId: existing.tenantId,
        transaction: result.transaction,
        status: result.status ?? asSubscriptionStatus(existing.status),
        planCode,
        autoRenewStatus: result.autoRenewStatus ?? existing.autoRenewStatus,
        gracePeriodExpiresAt: result.gracePeriodExpiresAt ?? result.transaction.gracePeriodExpiresAt,
        // Never move ordering timestamp backwards during a server-side poll.
        signedDate: txSigned > currentSigned ? result.transaction.signedDate : existing.signedDate,
        allowRebind: false,
        enforceAppAccountToken: false,
        allowEqualSignedDate: true,
        actor: SYSTEM_ACTOR,
        source: 'reconciliation',
      });
      return outcome.updated;
    });
  }

  async markReconcileChecked(originalTransactionId: string): Promise<void> {
    const existing = await this.repository.findSubscriptionByOriginalTx(this.db, originalTransactionId);
    if (existing) await this.repository.touchSubscriptionVerified(this.db, existing.id);
  }

  get systemActor(): BillingAuditActor {
    return SYSTEM_ACTOR;
  }
}
