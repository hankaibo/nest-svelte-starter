import { describe, expect, it } from 'vitest';
import { CONSOLE_TABS, consoleTabHref, parseConsoleTab } from './admin-console';

describe('admin console navigation helpers', () => {
	it('parses known tabs and falls back to overview', () => {
		expect(parseConsoleTab('files')).toBe('files');
		expect(parseConsoleTab('audit')).toBe('audit');
		expect(parseConsoleTab(null)).toBe('overview');
		expect(parseConsoleTab('unknown')).toBe('overview');
	});

	it('builds clean overview hrefs and tab query hrefs', () => {
		expect(consoleTabHref('/dashboard', 'overview')).toBe('/dashboard');
		expect(consoleTabHref('/dashboard', 'ai')).toBe('/dashboard?tab=ai');
	});

	it('exposes unique tab ids', () => {
		const ids = CONSOLE_TABS.map((tab) => tab.id);
		expect(new Set(ids).size).toBe(ids.length);
	});
});
