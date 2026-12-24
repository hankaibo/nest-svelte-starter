import { z } from 'zod';

export const PLAN_LIMIT_KEYS = [
  'storageBytes',
  'aiMonthlyTokens',
  'aiMonthlyCalls',
  'storesMax',
  'membersMax',
] as const;

export type PlanLimitKey = (typeof PLAN_LIMIT_KEYS)[number];

export const planLimitsSchema = z.object({
  storageBytes: z.number().int().nonnegative(),
  aiMonthlyTokens: z.number().int().nonnegative(),
  aiMonthlyCalls: z.number().int().nonnegative(),
  /** null = unlimited (only the max plan). */
  storesMax: z.number().int().nonnegative().nullable(),
  membersMax: z.number().int().nonnegative().nullable(),
});

export type PlanLimits = z.infer<typeof planLimitsSchema>;

export const DEFAULT_PLAN_CODE = 'free';

/** Code-level defaults; upserted into `plans` on startup and by the seed script. */
export const PLAN_LIMITS = {
  free: {
    storageBytes: 200 * 1024 * 1024,
    aiMonthlyTokens: 50_000,
    aiMonthlyCalls: 200,
    storesMax: 1,
    membersMax: 5,
  },
  pro: {
    storageBytes: 20 * 1024 * 1024 * 1024,
    aiMonthlyTokens: 2_000_000,
    aiMonthlyCalls: 2_000,
    storesMax: 5,
    membersMax: 30,
  },
  max: {
    storageBytes: 200 * 1024 * 1024 * 1024,
    aiMonthlyTokens: 20_000_000,
    aiMonthlyCalls: 20_000,
    storesMax: null,
    membersMax: null,
  },
} as const satisfies Record<string, PlanLimits>;

export const DEFAULT_PLANS: ReadonlyArray<{ code: string; name: string; limits: PlanLimits }> = [
  { code: 'free', name: '免费版', limits: PLAN_LIMITS.free },
  { code: 'pro', name: '专业版', limits: PLAN_LIMITS.pro },
  { code: 'max', name: '旗舰版', limits: PLAN_LIMITS.max },
];

export const planSchema = z.object({
  code: z.string(),
  name: z.string(),
  limits: planLimitsSchema,
  active: z.boolean(),
});

export const tenantQuotaOverrideSchema = z.object({
  key: z.enum(PLAN_LIMIT_KEYS),
  value: z.number().int().nonnegative(),
  note: z.string().nullable(),
  expiresAt: z.string().datetime().nullable(),
});

/** Effective entitlements: plan defaults overlaid with active quota overrides. */
export const tenantEntitlementsSchema = z.object({
  plan: z.string(),
  limits: planLimitsSchema,
  overrides: z.array(tenantQuotaOverrideSchema),
});

export const tenantUsageSchema = z.object({
  plan: z.string(),
  /** End of the current monthly AI usage period (UTC, exclusive). */
  periodEnd: z.string().datetime(),
  storage: z.object({
    usedBytes: z.number().int().nonnegative(),
    limitBytes: z.number().int().nonnegative(),
  }),
  ai: z.object({
    month: z.string(),
    tokens: z.number().int().nonnegative(),
    calls: z.number().int().nonnegative(),
    limitTokens: z.number().int().nonnegative(),
    limitCalls: z.number().int().nonnegative(),
  }),
});

export const updateTenantPlanSchema = z.object({
  plan: z.string().trim().min(1).max(40),
});

export const quotaOverrideInputSchema = z.object({
  key: z.enum(PLAN_LIMIT_KEYS),
  value: z.number().int().nonnegative(),
  note: z.string().trim().max(200).optional(),
  expiresAt: z.string().datetime().nullable().optional(),
});

/** PUT semantics: the list replaces all existing overrides of the tenant ([] clears them). */
export const replaceQuotaOverridesSchema = z.object({
  overrides: z
    .array(quotaOverrideInputSchema)
    .max(PLAN_LIMIT_KEYS.length)
    .refine((items) => new Set(items.map((item) => item.key)).size === items.length, {
      message: 'Duplicate override keys',
    }),
});

export type Plan = z.infer<typeof planSchema>;
export type TenantQuotaOverride = z.infer<typeof tenantQuotaOverrideSchema>;
export type TenantEntitlements = z.infer<typeof tenantEntitlementsSchema>;
export type TenantUsage = z.infer<typeof tenantUsageSchema>;
export type UpdateTenantPlanInput = z.infer<typeof updateTenantPlanSchema>;
export type QuotaOverrideInput = z.infer<typeof quotaOverrideInputSchema>;
export type ReplaceQuotaOverridesInput = z.infer<typeof replaceQuotaOverridesSchema>;