import { api } from './client.js';
import { clearAdminToken, setAdminToken } from './admin-token.js';
import type { AdminChangePasswordInput, AdminSignInInput, AdminToken, AdminUser } from './types.js';

export const adminAuthApi = {
	async signIn(input: AdminSignInInput): Promise<AdminToken> {
		const result = await api<AdminToken>('/admin/auth/sign-in', { method: 'POST', body: input });
		setAdminToken(result.accessToken);
		return result;
	},

	me() {
		return api<AdminUser>('/admin/auth/me');
	},

	async changePassword(input: AdminChangePasswordInput): Promise<AdminToken> {
		const result = await api<AdminToken>('/admin/auth/change-password', {
			method: 'POST',
			body: input
		});
		setAdminToken(result.accessToken);
		return result;
	},

	signOut(): void {
		clearAdminToken();
	}
};
