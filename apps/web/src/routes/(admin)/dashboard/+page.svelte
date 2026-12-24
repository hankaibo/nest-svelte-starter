<script lang="ts">
	import { resolve } from '$app/paths';
	import { goto } from '$app/navigation';
	import { auth } from '#lib/auth.svelte.js';
	import AdminAiPanel from '#lib/components/admin-ai-panel.svelte';
	import AdminAuditPanel from '#lib/components/admin-audit-panel.svelte';
	import AdminFilesPanel from '#lib/components/admin-files-panel.svelte';
	import AdminTenantsPanel from '#lib/components/admin-tenants-panel.svelte';
	import AdminUsersPanel from '#lib/components/admin-users-panel.svelte';
	import type { HealthResult } from '#lib/api/types.js';
	import { adminApi } from '#lib/api/admin.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import { Spinner } from '#lib/components/ui/spinner/index.js';
	import * as Card from '#lib/components/ui/card/index.js';
	import ActivityIcon from '@lucide/svelte/icons/activity';
	import BotIcon from '@lucide/svelte/icons/bot';
	import Building2Icon from '@lucide/svelte/icons/building-2';
	import FileStackIcon from '@lucide/svelte/icons/file-stack';
	import ScrollTextIcon from '@lucide/svelte/icons/scroll-text';

	type ConsoleTab = 'overview' | 'tenants' | 'ai' | 'files' | 'audit';

	const TABS: ReadonlyArray<{ id: ConsoleTab; label: string }> = [
		{ id: 'overview', label: '运营概览' },
		{ id: 'tenants', label: '租户与用户' },
		{ id: 'ai', label: 'AI 网关' },
		{ id: 'files', label: '文件存储' },
		{ id: 'audit', label: '审计与事件' }
	];

	let activeTab = $state<ConsoleTab>('overview');
	let health = $state<HealthResult | null>(null);
	let healthError = $state('');
	let healthLoading = $state(false);

	$effect(() => {
		if (!auth.loading && !auth.user) {
			void goto(resolve('/(admin-auth)/login'), { replaceState: true });
		}
	});

	// Load platform health once the admin session is known; re-runs if the session changes.
	$effect(() => {
		if (auth.loading || !auth.user) {
			return;
		}
		healthLoading = true;
		let cancelled = false;
		adminApi
			.health()
			.then((result) => {
				if (!cancelled) {
					health = result;
					healthError = '';
				}
			})
			.catch(() => {
				if (!cancelled) {
					healthError = '健康检查失败';
				}
			})
			.finally(() => {
				if (!cancelled) {
					healthLoading = false;
				}
			});
		return () => {
			cancelled = true;
		};
	});
</script>

<svelte:head>
	<title>管理控制台 · 平台管理员</title>
</svelte:head>

{#if auth.loading}
	<div class="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-10">
		<Skeleton class="h-9 w-64" />
		<div class="grid gap-6 lg:grid-cols-[1fr_20rem]">
			<Skeleton class="h-96 w-full" />
			<Skeleton class="h-64 w-full" />
		</div>
	</div>
{:else if !auth.user}
	<div class="flex min-h-[50svh] items-center justify-center gap-2 text-sm text-muted-foreground">
		<Spinner /> 正在前往登录页…
	</div>
{:else}
	<div class="mx-auto w-full max-w-6xl px-4 py-8 sm:py-10">
		<div class="mb-6 flex flex-wrap items-end justify-between gap-4">
			<div>
				<h1 class="text-2xl font-semibold tracking-tight">
					你好，{auth.user.displayName || auth.user.email}
				</h1>
				<p class="mt-1 text-sm text-muted-foreground">
					开发者后台：租户运营、AI 网关、文件存储与审计事件。
				</p>
			</div>
			<div class="flex items-center gap-2">
				<Badge variant="default">平台管理员</Badge>
			</div>
		</div>

		<nav class="mb-6 flex flex-wrap gap-2 border-b pb-3" aria-label="管理台分区">
			{#each TABS as tab (tab.id)}
				<Button
					type="button"
					size="sm"
					variant={activeTab === tab.id ? 'default' : 'ghost'}
					aria-current={activeTab === tab.id ? 'page' : undefined}
					onclick={() => (activeTab = tab.id)}
				>
					{tab.label}
				</Button>
			{/each}
		</nav>

		{#if activeTab === 'overview'}
			<div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
				<Card.Root class="w-full">
					<Card.Header class="flex flex-row items-center gap-2">
						<ActivityIcon class="size-4 text-muted-foreground" />
						<Card.Title class="text-sm">平台健康</Card.Title>
					</Card.Header>
					<Card.Content>
						{#if healthLoading}
							<Spinner class="size-4" />
						{:else if health}
							<p class="text-sm font-medium">{health.status}</p>
							<p class="mt-1 text-xs text-muted-foreground">数据库：{health.database}</p>
						{:else if healthError}
							<p class="text-sm text-destructive">{healthError}</p>
						{:else}
							<p class="text-sm text-muted-foreground">未加载</p>
						{/if}
					</Card.Content>
				</Card.Root>

				<Card.Root class="w-full">
					<Card.Header class="flex flex-row items-center gap-2">
						<Building2Icon class="size-4 text-muted-foreground" />
						<Card.Title class="text-sm">租户与用户</Card.Title>
					</Card.Header>
					<Card.Content class="flex flex-col items-start gap-3">
						<p class="text-xs text-muted-foreground">
							启用/禁用租户与用户，调整套餐、配额覆写并查看用量。
						</p>
						<Button variant="outline" size="sm" onclick={() => (activeTab = 'tenants')}>
							打开租户与用户
						</Button>
					</Card.Content>
				</Card.Root>

				<Card.Root class="w-full">
					<Card.Header class="flex flex-row items-center gap-2">
						<BotIcon class="size-4 text-muted-foreground" />
						<Card.Title class="text-sm">AI 网关</Card.Title>
					</Card.Header>
					<Card.Content class="flex flex-col items-start gap-3">
						<p class="text-xs text-muted-foreground">
							配置 OpenAI 兼容供应商与功能模型映射，测试连接。
						</p>
						<Button variant="outline" size="sm" onclick={() => (activeTab = 'ai')}>
							打开 AI 网关
						</Button>
					</Card.Content>
				</Card.Root>

				<Card.Root class="w-full">
					<Card.Header class="flex flex-row items-center gap-2">
						<FileStackIcon class="size-4 text-muted-foreground" />
						<Card.Title class="text-sm">文件存储</Card.Title>
					</Card.Header>
					<Card.Content class="flex flex-col items-start gap-3">
						<p class="text-xs text-muted-foreground">查看跨租户文件元数据、活跃占用与软删记录。</p>
						<Button variant="outline" size="sm" onclick={() => (activeTab = 'files')}>
							打开文件存储
						</Button>
					</Card.Content>
				</Card.Root>

				<Card.Root class="w-full">
					<Card.Header class="flex flex-row items-center gap-2">
						<ScrollTextIcon class="size-4 text-muted-foreground" />
						<Card.Title class="text-sm">审计与事件</Card.Title>
					</Card.Header>
					<Card.Content class="flex flex-col items-start gap-3">
						<p class="text-xs text-muted-foreground">
							检索租户/平台管理员审计日志，查看 outbox 待投递与死信。
						</p>
						<Button variant="outline" size="sm" onclick={() => (activeTab = 'audit')}>
							打开审计与事件
						</Button>
					</Card.Content>
				</Card.Root>
			</div>
		{:else if activeTab === 'tenants'}
			<div class="grid items-start gap-6 lg:grid-cols-[1fr_20rem]">
				<AdminTenantsPanel />
				<AdminUsersPanel />
			</div>
		{:else if activeTab === 'ai'}
			<AdminAiPanel />
		{:else if activeTab === 'files'}
			<AdminFilesPanel />
		{:else}
			<AdminAuditPanel />
		{/if}
	</div>
{/if}
