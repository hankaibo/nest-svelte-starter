import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import AdminUsersPanel from './admin-users-panel.svelte';

describe('AdminUsersPanel', () => {
	it('renders the tenant users management card shell', () => {
		const { body } = render(AdminUsersPanel);
		expect(body).toContain('租户用户');
		expect(body).toContain('搜索');
	});
});
