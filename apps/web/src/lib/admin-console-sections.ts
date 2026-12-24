export interface ConsolePlaceholderSection {
	title: string;
	description: string;
	endpoints: readonly string[];
}

/**
 * Capability areas intentionally not implemented in the scaffold yet.
 * Each entry names the endpoints a future implementation must add — no fake metrics.
 */
export const CONSOLE_PLACEHOLDER_SECTIONS: readonly ConsolePlaceholderSection[] = [
	{
		title: 'AI 能力与模型配置',
		description: '尚未接入；展示与维护模型路由、提示词和密钥状态需要新增管理员接口。',
		endpoints: ['GET /api/v1/admin/ai/config', 'PATCH /api/v1/admin/ai/config']
	},
	{
		title: '用量与调用统计',
		description: '尚未接入；按租户汇总请求量、Token 与配额需要新增统计接口。',
		endpoints: ['GET /api/v1/admin/usage']
	},
	{
		title: '订阅与套餐账单',
		description: '尚未接入；套餐变更和账单记录需要新增订阅接口。',
		endpoints: ['GET /api/v1/admin/subscriptions', 'PATCH /api/v1/admin/subscriptions/:tenantId']
	},
	{
		title: '审计与事件日志',
		description: '尚未接入；平台操作与 outbox 事件审计需要新增查询接口。',
		endpoints: ['GET /api/v1/admin/audit-logs', 'GET /api/v1/admin/events']
	},
	{
		title: '文件存储概览',
		description: '尚未接入；租户文件清单与容量统计需要新增管理员接口。',
		endpoints: ['GET /api/v1/admin/files']
	}
];
