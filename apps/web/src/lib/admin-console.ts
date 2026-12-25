export const CONSOLE_TABS = [
	{ id: 'overview', label: '运营概览', description: '平台健康与关键指标' },
	{ id: 'tenants', label: '租户与用户', description: '租户套餐、配额与用户状态' },
	{ id: 'ai', label: 'AI 网关', description: '供应商、密钥与功能路由' },
	{ id: 'files', label: '文件存储', description: '跨租户文件与容量' },
	{ id: 'audit', label: '审计与事件', description: '审计日志与 Outbox 队列' },
	{ id: 'admins', label: '管理员与密码', description: '管理员账号治理与修改当前密码' }
] as const;

export type ConsoleTab = (typeof CONSOLE_TABS)[number]['id'];

const TAB_IDS = new Set<string>(CONSOLE_TABS.map((tab) => tab.id));

/** Falls back to overview for missing or unknown `?tab=` values. */
export function parseConsoleTab(value: string | null | undefined): ConsoleTab {
	return value && TAB_IDS.has(value) ? (value as ConsoleTab) : 'overview';
}

/** Builds the dashboard href for a tab; overview keeps the clean path. */
export function consoleTabHref(base: string, tab: ConsoleTab): string {
	return tab === 'overview' ? base : `${base}?tab=${tab}`;
}
