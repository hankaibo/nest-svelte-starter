import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import AdminAuditPanel from './admin-audit-panel.svelte';

describe('AdminAuditPanel', () => {
	it('renders the audit log and outbox event shells', () => {
		const { body } = render(AdminAuditPanel);
		expect(body).toContain('审计日志');
		expect(body).toContain('Outbox 事件');
		expect(body).toContain('按动作筛选');
		expect(body).toContain('租户 ID（UUID）');
	});
});
