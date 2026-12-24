import { ForbiddenException } from '@nestjs/common';
import type { PlanLimits } from '@starter/contracts';
import type { QuotaResource } from './entitlement.service.js';

/** UTC monthly period of AI usage counters (`YYYY-MM`). */
export const aiPeriodOf = (now: Date): string =>
  `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;

/** First instant of the next UTC month; the current period covers `[start, end)`. */
export const aiPeriodEnd = (now: Date): Date => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));

export const applyQuotaOverrides = (
  base: PlanLimits,
  overrides: ReadonlyArray<{ key: string; value: number }>,
): PlanLimits => {
  const limits: PlanLimits = { ...base };
  for (const override of overrides) {
    if (override.key in limits) {
      limits[override.key as keyof PlanLimits] = override.value;
    }
  }
  return limits;
};

export const quotaExceeded = (resource: QuotaResource): ForbiddenException =>
  new ForbiddenException({
    statusCode: 403,
    message: `Quota exceeded for ${resource}`,
    code: 'QUOTA_EXCEEDED',
    resource,
  });