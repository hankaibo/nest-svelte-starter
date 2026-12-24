import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import AdminAiPanel from './admin-ai-panel.svelte';

describe('AdminAiPanel', () => {
	it('renders the AI provider and feature configuration shell', () => {
		const { body } = render(AdminAiPanel);
		expect(body).toContain('AI 能力与模型配置');
		expect(body).toContain('仅展示末四位');
	});
});
