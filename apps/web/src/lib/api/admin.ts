import { api } from './client.js';
import type {
	AdminQuery,
	AdminTenantDetail,
	AdminTenantUser,
	AiFeature,
	AiProvider,
	AiProviderTestResult,
	CreateAiProviderInput,
	AdminUserDetail,
	HealthResult,
	Paginated,
	Plan,
	ReplaceQuotaOverridesInput,
	SetTenantStatusInput,
	SetTenantUserStatusInput,
	Tenant,
	TenantEntitlements,
	TenantUsage,
	TestAiProviderInput,
	UpdateAiProviderInput,
	UpdateTenantPlanInput,
	UpsertAiFeatureInput
} from './types.js';

function queryString(params: Partial<AdminQuery> = {}): string {
	const query = new URLSearchParams();
	query.set('page', String(params.page ?? 1));
	query.set('limit', String(params.limit ?? 20));
	if (params.search?.trim()) {
		query.set('search', params.search.trim());
	}
	return query.toString();
}

export const adminApi = {
	health() {
		return api<HealthResult>('/admin/health');
	},

	listTenants(params: Partial<AdminQuery> = {}) {
		return api<Paginated<Tenant>>(`/admin/tenants?${queryString(params)}`);
	},

	getTenant(id: string) {
		return api<AdminTenantDetail>(`/admin/tenants/${id}`);
	},

	setTenantStatus(id: string, input: SetTenantStatusInput) {
		return api<Tenant>(`/admin/tenants/${id}/status`, { method: 'PATCH', body: input });
	},

	listPlans() {
		return api<Plan[]>('/admin/plans');
	},

	getTenantEntitlements(id: string) {
		return api<TenantEntitlements>(`/admin/tenants/${id}/entitlements`);
	},

	setTenantPlan(id: string, input: UpdateTenantPlanInput) {
		return api<Tenant>(`/admin/tenants/${id}/plan`, { method: 'PUT', body: input });
	},

	replaceTenantQuotaOverrides(id: string, input: ReplaceQuotaOverridesInput) {
		return api<TenantEntitlements>(`/admin/tenants/${id}/quota-overrides`, {
			method: 'PUT',
			body: input
		});
	},

	getTenantUsage(id: string) {
		return api<TenantUsage>(`/admin/tenants/${id}/usage`);
	},

	listAiProviders() {
		return api<AiProvider[]>('/admin/ai-providers');
	},

	createAiProvider(input: CreateAiProviderInput) {
		return api<AiProvider>('/admin/ai-providers', { method: 'POST', body: input });
	},

	updateAiProvider(id: string, input: UpdateAiProviderInput) {
		return api<AiProvider>(`/admin/ai-providers/${id}`, { method: 'PATCH', body: input });
	},

	testAiProvider(id: string, input: TestAiProviderInput) {
		return api<AiProviderTestResult>(`/admin/ai-providers/${id}/test`, {
			method: 'POST',
			body: input
		});
	},

	listAiFeatures() {
		return api<AiFeature[]>('/admin/ai-features');
	},

	upsertAiFeature(code: string, input: UpsertAiFeatureInput) {
		return api<AiFeature>(`/admin/ai-features/${encodeURIComponent(code)}`, {
			method: 'PUT',
			body: input
		});
	},

	listUsers(params: Partial<AdminQuery> = {}) {
		return api<Paginated<AdminTenantUser>>(`/admin/users?${queryString(params)}`);
	},

	getUser(id: string) {
		return api<AdminUserDetail>(`/admin/users/${id}`);
	},

	setUserStatus(id: string, input: SetTenantUserStatusInput) {
		return api<{ disabled: boolean }>(`/admin/users/${id}/status`, {
			method: 'PATCH',
			body: input
		});
	}
};
