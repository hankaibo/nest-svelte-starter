import { describe, expect, it } from 'vitest';
import { CONSOLE_PLACEHOLDER_SECTIONS } from './admin-console-sections';

describe('CONSOLE_PLACEHOLDER_SECTIONS', () => {
	it('names the endpoints each not-yet-implemented capability will need', () => {
		for (const section of CONSOLE_PLACEHOLDER_SECTIONS) {
			expect(section.title.length).toBeGreaterThan(0);
			expect(section.description.length).toBeGreaterThan(0);
			expect(section.endpoints.length).toBeGreaterThan(0);
			for (const endpoint of section.endpoints) {
				expect(endpoint).toMatch(/^GET |^PATCH /);
			}
		}
	});

	it('does not fabricate any data', () => {
		for (const section of CONSOLE_PLACEHOLDER_SECTIONS) {
			expect(section).not.toHaveProperty('metrics');
			expect(section).not.toHaveProperty('numbers');
		}
	});
});
