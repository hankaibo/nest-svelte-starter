import { api } from './client.js';
import type {
	AdminUserRecord,
	AdminUsersQuery,
	Paginated,
	SetUserStatusInput,
	UpdateUserRolesInput
} from './types.js';

export const adminApi = {
	listUsers(params: Partial<AdminUsersQuery> = {}) {
		const query = new URLSearchParams();
		query.set('page', String(params.page ?? 1));
		query.set('limit', String(params.limit ?? 20));
		if (params.search?.trim()) {
			query.set('search', params.search.trim());
		}
		return api<Paginated<AdminUserRecord>>(`/admin/users?${query.toString()}`);
	},

	updateRoles(id: string, input: UpdateUserRolesInput) {
		return api<AdminUserRecord>(`/admin/users/${id}/roles`, { method: 'PATCH', body: input });
	},

	setStatus(id: string, input: SetUserStatusInput) {
		return api<AdminUserRecord>(`/admin/users/${id}/status`, { method: 'PATCH', body: input });
	}
};
