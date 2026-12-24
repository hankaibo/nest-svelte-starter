import { api } from './client.js';
import { clearAdminToken, setAdminToken } from './admin-token.js';
import type { AdminSignInInput, AdminToken, AdminUser } from './types.js';

export const adminAuthApi = {
	async signIn(input: AdminSignInInput): Promise<AdminToken> {
		const result = await api<AdminToken>('/admin/auth/sign-in', { method: 'POST', body: input });
		setAdminToken(result.accessToken);
		return result;
	},

	me() {
		return api<AdminUser>('/admin/auth/me');
	},

	signOut(): void {
		clearAdminToken();
	}
};
