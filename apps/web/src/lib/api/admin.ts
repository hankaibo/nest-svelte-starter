import { api } from './client.js';
import type {
	AdminAuditLogsResponse,
	AdminAuditQuery,
	AdminCreateInput,
	AdminResetPasswordInput,
	AdminStatusInput,
	AdminUser,
	AdminEventsOverview,
	AdminFileQuery,
	AdminPlatformAuditEvent,
	AdminPlatformAuditQuery,
	AdminFilesResponse,
	AdminQuery,
	AdminTenantDetail,
	AdminTenantUser,
	AiFeature,
	AiProvider,
	AiProviderTestResult,
	AppleSubscriptionView,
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

export interface AdminFileFilters extends Partial<AdminFileQuery> {
	page?: number;
	limit?: number;
}

export interface AdminAuditFilters extends Partial<AdminAuditQuery> {
	page?: number;
	limit?: number;
}

function withQuery(path: string, params: Record<string, string | number | undefined>): string {
	const query = new URLSearchParams();
	for (const [key, value] of Object.entries(params)) {
		if (value === undefined || value === '') continue;
		query.set(key, String(value));
	}
	const serialized = query.toString();
	return serialized ? `${path}?${serialized}` : path;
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

	getTenantSubscription(id: string) {
		return api<AppleSubscriptionView>(`/admin/tenants/${id}/subscription`);
	},

	listAdminFiles(filters: AdminFileFilters = {}) {
		return api<AdminFilesResponse>(
			withQuery('/admin/files', {
				page: filters.page ?? 1,
				limit: filters.limit ?? 20,
				search: filters.search?.trim() || undefined,
				tenantId: filters.tenantId,
				purpose: filters.purpose?.trim() || undefined,
				visibility: filters.visibility,
				status: filters.status
			})
		);
	},

	listAdminAuditLogs(filters: AdminAuditFilters = {}) {
		return api<AdminAuditLogsResponse>(
			withQuery('/admin/audit-logs', {
				page: filters.page ?? 1,
				limit: filters.limit ?? 20,
				tenantId: filters.tenantId,
				action: filters.action?.trim() || undefined,
				actorType: filters.actorType
			})
		);
	},

	getAdminEvents(limit = 20) {
		return api<AdminEventsOverview>(withQuery('/admin/events', { limit }));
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
	},

	listAdmins() {
		return api<AdminUser[]>('/admin/admins');
	},

	listPlatformAuditEvents(params: Partial<AdminPlatformAuditQuery> = {}) {
		const query = new URLSearchParams();
		query.set('limit', String(params.limit ?? 50));
		return api<AdminPlatformAuditEvent[]>(`/admin/admins/audit-events?${query.toString()}`);
	},

	createAdmin(input: AdminCreateInput) {
		return api<AdminUser>('/admin/admins', { method: 'POST', body: input });
	},

	setAdminStatus(id: string, input: AdminStatusInput) {
		return api<AdminUser>(`/admin/admins/${id}/status`, { method: 'PATCH', body: input });
	},

	resetAdminPassword(id: string, input: AdminResetPasswordInput) {
		return api<AdminUser>(`/admin/admins/${id}/reset-password`, { method: 'POST', body: input });
	}
};
