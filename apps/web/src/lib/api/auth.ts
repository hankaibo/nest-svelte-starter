import { api, apiUpload } from './client.js';
import type {
	AuthUser,
	SessionInfo,
	SignInInput,
	SignUpInput,
	UpdateProfileInput
} from './types.js';

export const authApi = {
	signUp(input: SignUpInput) {
		return api<AuthUser>('/auth/sign-up', { method: 'POST', body: input });
	},
	signIn(input: SignInInput) {
		return api<AuthUser>('/auth/sign-in', { method: 'POST', body: input });
	},
	async signOut() {
		await api<{ success: boolean }>('/auth/sign-out', { method: 'POST', body: {} });
	},
	me() {
		return api<AuthUser>('/auth/me');
	},
	updateProfile(input: UpdateProfileInput) {
		return api<AuthUser>('/auth/me', { method: 'PATCH', body: input });
	},
	uploadAvatar(file: File) {
		const form = new FormData();
		form.append('file', file);
		return apiUpload<AuthUser>('/users/me/avatar', form);
	},
	removeAvatar() {
		return api<AuthUser>('/users/me/avatar', { method: 'DELETE' });
	},
	sendVerification() {
		return api<{ expiresAt: string }>('/auth/email/verification', { method: 'POST', body: {} });
	},
	verifyEmail(token: string) {
		return api<{ success: boolean; email: string }>('/auth/email/verify', {
			method: 'POST',
			body: { token }
		});
	},
	forgotPassword(email: string) {
		return api<{ message: string }>('/auth/password/forgot', { method: 'POST', body: { email } });
	},
	resetPassword(input: { token: string; password: string }) {
		return api<AuthUser>('/auth/password/reset', { method: 'POST', body: input });
	},
	requestMagicLink(email: string) {
		return api<{ expiresAt: string }>('/auth/magic-link', { method: 'POST', body: { email } });
	},
	consumeMagicLink(token: string) {
		return api<AuthUser>('/auth/magic-link/consume', { method: 'POST', body: { token } });
	},
	listSessions() {
		return api<SessionInfo[]>('/auth/sessions');
	},
	revokeSession(id: string) {
		return api<void>(`/auth/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
	},
	signOutEverywhere() {
		return api<{ success: boolean }>('/auth/sessions/revoke-all', { method: 'POST', body: {} });
	}
};
