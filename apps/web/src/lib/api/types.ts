export type {
	AdminQuery,
	AdminSignInInput,
	AdminTenantDetail,
	AdminTenantUser,
	AdminToken,
	AdminUser,
	AdminUserDetail,
	AdminUserMembership,
	AiFeature,
	AiProvider,
	AiProviderKind,
	AiProviderTestResult,
	CreateAiProviderInput,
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
	TestAiProviderInput,
	UpdateAiProviderInput,
	UpdateTenantPlanInput,
	UpsertAiFeatureInput
} from '@starter/contracts';

export interface HealthResult {
	status: 'ok';
	database: 'up';
	uptime: number;
	timestamp: string;
}
