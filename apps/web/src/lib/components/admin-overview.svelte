<script lang="ts">
	import { onMount } from 'svelte';
	import { adminApi } from '#lib/api/admin.js';
	import { errorMessage } from '#lib/api/client.js';
	import type { AdminEventsOverview, AdminFileSummary, HealthResult } from '#lib/api/types.js';
	import type { ConsoleTab } from '#lib/admin-console.js';
	import { formatBytes, formatCount } from '#lib/entitlements.js';
	import { formatDate } from '#lib/redirect.js';
	import AdminErrorState from '#lib/components/admin-error-state.svelte';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Card from '#lib/components/ui/card/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import { Spinner } from '#lib/components/ui/spinner/index.js';
	import ActivityIcon from '@lucide/svelte/icons/activity';
	import BotIcon from '@lucide/svelte/icons/bot';
	import Building2Icon from '@lucide/svelte/icons/building-2';
	import FileStackIcon from '@lucide/svelte/icons/file-stack';
	import RefreshCwIcon from '@lucide/svelte/icons/refresh-cw';
	import ScrollTextIcon from '@lucide/svelte/icons/scroll-text';
	import UsersIcon from '@lucide/svelte/icons/users';

	let {
		onNavigate
	}: {
		onNavigate?: (tab: ConsoleTab) => void;
	} = $props();

	let loading = $state(true);
	let refreshing = $state(false);
	let loadError = $state('');
	let loadedAt = $state<string | null>(null);

	let health = $state<HealthResult | null>(null);
	let healthError = $state('');
	let tenantTotal = $state<number | null>(null);
	let tenantError = $state('');
	let userTotal = $state<number | null>(null);
	let userError = $state('');
	let fileSummary = $state<AdminFileSummary | null>(null);
	let fileError = $state('');
	let events = $state<AdminEventsOverview | null>(null);
	let eventsError = $state('');

	async function loadOverview(options: { silent?: boolean } = {}) {
		if (options.silent) refreshing = true;
		else loading = true;
		loadError = '';
		const [healthRes, tenantsRes, usersRes, filesRes, eventsRes] = await Promise.allSettled([
			adminApi.health(),
			adminApi.listTenants({ page: 1, limit: 1 }),
			adminApi.listUsers({ page: 1, limit: 1 }),
			adminApi.listAdminFiles({ page: 1, limit: 1 }),
			adminApi.getAdminEvents(1)
		]);

		if (healthRes.status === 'fulfilled') {
			health = healthRes.value;
			healthError = '';
		} else {
			healthError = errorMessage(healthRes.reason);
		}

		if (tenantsRes.status === 'fulfilled') {
			tenantTotal = tenantsRes.value.total;
			tenantError = '';
		} else {
			tenantError = errorMessage(tenantsRes.reason);
		}

		if (usersRes.status === 'fulfilled') {
			userTotal = usersRes.value.total;
			userError = '';
		} else {
			userError = errorMessage(usersRes.reason);
		}

		if (filesRes.status === 'fulfilled') {
			fileSummary = filesRes.value.summary;
			fileError = '';
		} else {
			fileError = errorMessage(filesRes.reason);
		}

		if (eventsRes.status === 'fulfilled') {
			events = eventsRes.value;
			eventsError = '';
		} else {
			eventsError = errorMessage(eventsRes.reason);
		}

		const failed = [healthRes, tenantsRes, usersRes, filesRes, eventsRes].filter(
			(result) => result.status === 'rejected'
		).length;
		if (failed === 5) loadError = '概览数据加载失败，请检查 API 与数据库连接。';
		loadedAt = new Date().toISOString();
		loading = false;
		refreshing = false;
	}

	onMount(() => {
		void loadOverview();
	});
</script>

<div class="flex flex-col gap-6">
	<div class="flex flex-wrap items-end justify-between gap-3">
		<div>
			<h2 class="text-base font-semibold">运营概览</h2>
			<p class="mt-1 text-sm text-muted-foreground">
				平台健康与关键运营指标；点击卡片可进入对应分区。
				{#if loadedAt}
					<span class="ml-1">更新于 {formatDate(loadedAt)}</span>
				{/if}
			</p>
		</div>
		<Button
			type="button"
			variant="outline"
			size="sm"
			disabled={loading || refreshing}
			onclick={() => void loadOverview({ silent: true })}
		>
			{#if refreshing}
				<Spinner class="size-3.5" />
			{:else}
				<RefreshCwIcon class="size-3.5" />
			{/if}
			刷新
		</Button>
	</div>

	{#if loading}
		<div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
			{#each Array.from({ length: 4 }, (_, i) => i) as i (i)}
				<Skeleton class="h-28 w-full" />
			{/each}
		</div>
		<div class="grid gap-4 lg:grid-cols-2">
			<Skeleton class="h-44 w-full" />
			<Skeleton class="h-44 w-full" />
		</div>
	{:else if loadError && !health && !tenantTotal && !userTotal && !fileSummary && !events}
		<AdminErrorState message={loadError} onRetry={() => loadOverview()} />
	{:else}
		{#if loadError}
			<p
				class="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
			>
				{loadError}
			</p>
		{/if}

		<div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
			<button
				type="button"
				class="rounded-xl border bg-card p-4 text-left shadow-sm transition-colors hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
				onclick={() => onNavigate?.('tenants')}
			>
				<div class="flex items-center justify-between gap-2">
					<span class="text-xs text-muted-foreground">租户总数</span>
					<Building2Icon class="size-4 text-muted-foreground" />
				</div>
				{#if tenantError}
					<p class="mt-2 text-sm text-destructive">加载失败</p>
				{:else if tenantTotal !== null}
					<p class="mt-2 text-2xl font-semibold tabular-nums">{formatCount(tenantTotal)}</p>
				{:else}
					<Skeleton class="mt-2 h-8 w-16" />
				{/if}
				<p class="mt-1 text-xs text-muted-foreground">管理套餐与配额</p>
			</button>

			<button
				type="button"
				class="rounded-xl border bg-card p-4 text-left shadow-sm transition-colors hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
				onclick={() => onNavigate?.('tenants')}
			>
				<div class="flex items-center justify-between gap-2">
					<span class="text-xs text-muted-foreground">注册用户</span>
					<UsersIcon class="size-4 text-muted-foreground" />
				</div>
				{#if userError}
					<p class="mt-2 text-sm text-destructive">加载失败</p>
				{:else if userTotal !== null}
					<p class="mt-2 text-2xl font-semibold tabular-nums">{formatCount(userTotal)}</p>
				{:else}
					<Skeleton class="mt-2 h-8 w-16" />
				{/if}
				<p class="mt-1 text-xs text-muted-foreground">Sign in with Apple 用户</p>
			</button>

			<button
				type="button"
				class="rounded-xl border bg-card p-4 text-left shadow-sm transition-colors hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
				onclick={() => onNavigate?.('files')}
			>
				<div class="flex items-center justify-between gap-2">
					<span class="text-xs text-muted-foreground">活跃文件</span>
					<FileStackIcon class="size-4 text-muted-foreground" />
				</div>
				{#if fileError}
					<p class="mt-2 text-sm text-destructive">加载失败</p>
				{:else if fileSummary}
					<p class="mt-2 text-2xl font-semibold tabular-nums">
						{formatCount(fileSummary.activeCount)}
					</p>
					<p class="mt-1 text-xs text-muted-foreground">
						占用 {formatBytes(fileSummary.activeBytes)}
					</p>
				{:else}
					<Skeleton class="mt-2 h-8 w-16" />
				{/if}
			</button>

			<button
				type="button"
				class="rounded-xl border bg-card p-4 text-left shadow-sm transition-colors hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
				onclick={() => onNavigate?.('audit')}
			>
				<div class="flex items-center justify-between gap-2">
					<span class="text-xs text-muted-foreground">Outbox 死信</span>
					<ScrollTextIcon class="size-4 text-muted-foreground" />
				</div>
				{#if eventsError}
					<p class="mt-2 text-sm text-destructive">加载失败</p>
				{:else if events}
					<p
						class="mt-2 text-2xl font-semibold tabular-nums {events.summary.deadLetters > 0
							? 'text-destructive'
							: ''}"
					>
						{formatCount(events.summary.deadLetters)}
					</p>
					<p class="mt-1 text-xs text-muted-foreground">
						待投递 {formatCount(events.summary.pendingMessages)} · 重试{' '}
						{formatCount(events.summary.retryingMessages)}
					</p>
				{:else}
					<Skeleton class="mt-2 h-8 w-16" />
				{/if}
			</button>
		</div>

		<div class="grid gap-4 lg:grid-cols-2">
			<Card.Root>
				<Card.Header class="flex flex-row items-center justify-between gap-2">
					<div class="flex items-center gap-2">
						<ActivityIcon class="size-4 text-muted-foreground" />
						<Card.Title class="text-sm">平台健康</Card.Title>
					</div>
					{#if health}
						<Badge
							variant={health.status === 'ok' && health.database === 'up'
								? 'default'
								: 'destructive'}
						>
							{health.status === 'ok' && health.database === 'up' ? '运行正常' : '异常'}
						</Badge>
					{/if}
				</Card.Header>
				<Card.Content>
					{#if healthError}
						<p class="text-sm text-destructive">{healthError}</p>
					{:else if health}
						<dl class="grid grid-cols-2 gap-3 text-sm">
							<div class="rounded-lg border px-3 py-2">
								<dt class="text-xs text-muted-foreground">API 状态</dt>
								<dd class="mt-1 font-medium">{health.status}</dd>
							</div>
							<div class="rounded-lg border px-3 py-2">
								<dt class="text-xs text-muted-foreground">数据库</dt>
								<dd class="mt-1 font-medium">{health.database}</dd>
							</div>
						</dl>
					{:else}
						<Skeleton class="h-16 w-full" />
					{/if}
				</Card.Content>
			</Card.Root>

			<Card.Root>
				<Card.Header class="flex flex-row items-center justify-between gap-2">
					<div class="flex items-center gap-2">
						<BotIcon class="size-4 text-muted-foreground" />
						<Card.Title class="text-sm">快捷入口</Card.Title>
					</div>
				</Card.Header>
				<Card.Content class="grid gap-2 sm:grid-cols-2">
					<Button variant="outline" class="justify-start" onclick={() => onNavigate?.('tenants')}>
						<Building2Icon class="size-4" /> 租户与用户
					</Button>
					<Button variant="outline" class="justify-start" onclick={() => onNavigate?.('ai')}>
						<BotIcon class="size-4" /> AI 网关
					</Button>
					<Button variant="outline" class="justify-start" onclick={() => onNavigate?.('files')}>
						<FileStackIcon class="size-4" /> 文件存储
					</Button>
					<Button variant="outline" class="justify-start" onclick={() => onNavigate?.('audit')}>
						<ScrollTextIcon class="size-4" /> 审计与事件
					</Button>
				</Card.Content>
			</Card.Root>
		</div>
	{/if}
</div>
