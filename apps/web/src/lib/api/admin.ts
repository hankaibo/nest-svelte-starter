import { api } from './client.js';
import type {
	AdminQuery,
	AdminTenantDetail,
	AdminTenantUser,
	AdminUserDetail,
	HealthResult,
	Paginated,
	SetTenantStatusInput,
	SetTenantUserStatusInput,
	Tenant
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
