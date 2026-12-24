const ADMIN_TOKEN_KEY = 'admin_access_token';

/** The platform admin console uses a short-lived Bearer token in sessionStorage (never cookies). */
export function getAdminToken(): string | null {
	if (typeof sessionStorage === 'undefined') {
		return null;
	}
	return sessionStorage.getItem(ADMIN_TOKEN_KEY);
}

export function setAdminToken(token: string): void {
	sessionStorage.setItem(ADMIN_TOKEN_KEY, token);
}

export function clearAdminToken(): void {
	if (typeof sessionStorage === 'undefined') {
		return;
	}
	sessionStorage.removeItem(ADMIN_TOKEN_KEY);
}
