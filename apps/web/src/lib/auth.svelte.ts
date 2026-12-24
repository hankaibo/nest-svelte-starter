import { getAdminToken } from './api/admin-token.js';
import { adminAuthApi } from './api/admin-auth.js';
import { ApiError } from './api/client.js';
import type { AdminUser } from './api/types.js';

/** Admin-only rune store, mirroring `/admin/auth/me` for the developer console header. */
class AdminAuthStore {
	user = $state<AdminUser | null>(null);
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
		if (!getAdminToken()) {
			this.user = null;
			this.loading = false;
			return;
		}
		try {
			this.user = await adminAuthApi.me();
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

	setUser(user: AdminUser | null): void {
		this.user = user;
		this.loading = false;
	}

	logout(): void {
		adminAuthApi.signOut();
		this.user = null;
	}
}

export const auth = new AdminAuthStore();
