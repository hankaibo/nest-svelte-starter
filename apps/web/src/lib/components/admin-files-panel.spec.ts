import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import AdminFilesPanel from './admin-files-panel.svelte';

describe('AdminFilesPanel', () => {
	it('renders the storage overview shell with filters', () => {
		const { body } = render(AdminFilesPanel);
		expect(body).toContain('文件存储概览');
		expect(body).toContain('搜索文件');
		expect(body).toContain('租户 ID（UUID）');
		expect(body).toContain('用途（purpose）');
		expect(body).toContain('文件状态');
		expect(body).toContain('可见性');
	});
});
