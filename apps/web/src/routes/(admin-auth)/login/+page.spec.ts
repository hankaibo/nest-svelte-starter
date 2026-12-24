import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import LoginPage from './+page.svelte';

describe('LoginPage', () => {
	it('renders the admin login form', () => {
		const { body } = render(LoginPage);
		expect(body).toContain('平台管理员登录');
		expect(body).toContain('登录控制台');
	});
});
