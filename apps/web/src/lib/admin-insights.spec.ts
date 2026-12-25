import { describe, expect, it } from 'vitest';
import { describeActor, formatDurationMs, isUuid, previewJson, shortId } from './admin-insights';

describe('admin insights helpers', () => {
	it('shortens long identifiers and keeps short values intact', () => {
		expect(shortId('12345678-1234-4234-8234-123456789012')).toBe('12345678…');
		expect(shortId('abc')).toBe('abc');
		expect(shortId(null)).toBe('—');
		expect(isUuid('12345678-1234-4234-8234-123456789012')).toBe(true);
		expect(isUuid('not-a-uuid')).toBe(false);
	});

	it('previews audit payloads on one line', () => {
		expect(previewJson({})).toBe('—');
		expect(previewJson(null)).toBe('—');
		expect(previewJson({ from: 'A', to: 'B' })).toBe('{"from":"A","to":"B"}');
		const long = previewJson({ text: 'x'.repeat(200) }, 20);
		expect(long).toHaveLength(20);
		expect(long.endsWith('…')).toBe(true);
	});

	it('formats durations and actor labels', () => {
		expect(formatDurationMs(450)).toBe('450 ms');
		expect(formatDurationMs(1500)).toBe('1.5 s');
		expect(describeActor('platform_admin', '12345678-1234-4234-8234-123456789012')).toBe(
			'管理员 12345678…'
		);
		expect(describeActor('user', null)).toBe('用户 —');
	});
});
