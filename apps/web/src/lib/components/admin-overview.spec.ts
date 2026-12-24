import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import AdminOverview from './admin-overview.svelte';

describe('AdminOverview', () => {
	it('renders the overview heading and loading shell', () => {
		const { body } = render(AdminOverview);
		expect(body).toContain('运营概览');
		expect(body).toContain('平台健康与关键运营指标');
		expect(body).toContain('data-slot="skeleton"');
	});
});
