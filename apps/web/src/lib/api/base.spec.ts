import { describe, expect, it } from 'vitest';
import { DEFAULT_API_BASE, resolveApiBase } from './base';

describe('resolveApiBase()', () => {
	it('defaults to the same-origin API path', () => {
		expect(resolveApiBase(undefined)).toBe(DEFAULT_API_BASE);
		expect(resolveApiBase('  ')).toBe('/api/v1');
	});

	it('uses an absolute API origin and drops trailing slashes', () => {
		expect(resolveApiBase(' https://api-demo.mypandora.cn/api/v1/ ')).toBe(
			'https://api-demo.mypandora.cn/api/v1'
		);
	});
});
