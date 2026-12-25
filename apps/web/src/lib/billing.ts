import type { SubscriptionStatus } from '#lib/api/types.js';

const STATUS_LABELS: Record<SubscriptionStatus, string> = {
	active: '生效中',
	grace_period: '宽限期',
	billing_retry: '扣款重试中',
	expired: '已过期',
	revoked: '已撤销'
};

export function subscriptionStatusLabel(status: SubscriptionStatus): string {
	return STATUS_LABELS[status] ?? status;
}

export function subscriptionStatusVariant(
	status: SubscriptionStatus
): 'default' | 'secondary' | 'destructive' | 'outline' {
	if (status === 'active') return 'default';
	if (status === 'grace_period' || status === 'billing_retry') return 'secondary';
	return 'destructive';
}

export function appleEnvironmentLabel(environment: 'sandbox' | 'production'): string {
	return environment === 'production' ? '生产' : '沙盒';
}
