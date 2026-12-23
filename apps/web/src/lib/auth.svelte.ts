import { authApi } from './api/auth';
import { ApiError } from './api/client';
import type { AuthUser } from './api/types';

/**
 * Small rune-based auth store shared by the header and the dashboard.
 * The source of truth is the HttpOnly session cookie; this only mirrors `/auth/me`.
 */
class AuthStore {
	user = $state<AuthUser | null>(null);
	loading = $state(true);
	#started = false;

	async init(): Promise<void> {
		if (this.#started) {
			return;
		}
		this.#started = true;
		await this.refresh();
	}

	async refresh(): Promise<void> {
		try {
			this.user = await authApi.me();
		} catch (error) {
			if (error instanceof ApiError && error.status === 401) {
				this.user = null;
			} else {
				console.error(error);
			}
		} finally {
			this.loading = false;
		}
	}

	setUser(user: AuthUser | null): void {
		this.user = user;
		this.loading = false;
	}

	async logout(): Promise<void> {
		await authApi.signOut();
		this.user = null;
	}
}

export const auth = new AuthStore();
