import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import AdminTenantsPanel from './admin-tenants-panel.svelte';

describe('AdminTenantsPanel', () => {
	it('renders the tenants management card shell', () => {
		const { body } = render(AdminTenantsPanel);
		expect(body).toContain('租户管理');
		expect(body).toContain('搜索');
		expect(body).toContain('调整套餐');
	});
});
