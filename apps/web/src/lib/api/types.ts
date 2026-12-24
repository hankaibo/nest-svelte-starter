export type {
	AdminQuery,
	AdminSignInInput,
	AdminTenantDetail,
	AdminTenantUser,
	AdminToken,
	AdminUser,
	AdminUserDetail,
	AdminUserMembership,
	Paginated,
	Plan,
	PlanLimitKey,
	PlanLimits,
	QuotaOverrideInput,
	ReplaceQuotaOverridesInput,
	SetTenantStatusInput,
	SetTenantUserStatusInput,
	Tenant,
	TenantEntitlements,
	TenantMember,
	TenantQuotaOverride,
	TenantStatus,
	TenantUsage,
	UpdateTenantPlanInput
} from '@starter/contracts';

export interface HealthResult {
	status: 'ok';
	database: 'up';
	uptime: number;
	timestamp: string;
}
