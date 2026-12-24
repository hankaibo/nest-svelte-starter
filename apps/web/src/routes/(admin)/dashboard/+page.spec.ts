import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import DashboardPage from './+page.svelte';

describe('DashboardPage', () => {
	it('renders the loading skeleton while the admin session is loading', () => {
		const { body } = render(DashboardPage);
		expect(body).toContain('data-slot="skeleton"');
	});
});
