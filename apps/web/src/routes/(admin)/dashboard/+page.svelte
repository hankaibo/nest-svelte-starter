<script lang="ts">
	import { resolve } from '$app/paths';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { auth } from '#lib/auth.svelte.js';
	import { CONSOLE_TABS, consoleTabHref, parseConsoleTab } from '#lib/admin-console.js';
	import type { ConsoleTab } from '#lib/admin-console.js';
	import AdminAccountsPanel from '#lib/components/admin-accounts-panel.svelte';
	import AdminAiPanel from '#lib/components/admin-ai-panel.svelte';
	import AdminAuditPanel from '#lib/components/admin-audit-panel.svelte';
	import AdminFilesPanel from '#lib/components/admin-files-panel.svelte';
	import AdminOverview from '#lib/components/admin-overview.svelte';
	import AdminTenantsPanel from '#lib/components/admin-tenants-panel.svelte';
	import AdminUsersPanel from '#lib/components/admin-users-panel.svelte';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import { Spinner } from '#lib/components/ui/spinner/index.js';
	import BotIcon from '@lucide/svelte/icons/bot';
	import Building2Icon from '@lucide/svelte/icons/building-2';
	import FileStackIcon from '@lucide/svelte/icons/file-stack';
	import LayoutDashboardIcon from '@lucide/svelte/icons/layout-dashboard';
	import ScrollTextIcon from '@lucide/svelte/icons/scroll-text';
	import UserCogIcon from '@lucide/svelte/icons/user-cog';

	const activeTab = $derived(parseConsoleTab(page.url.searchParams.get('tab')));

	function selectTab(tab: ConsoleTab) {
		if (tab === activeTab) return;
		const base = resolve('/(admin)/dashboard');
		// 运行时拼接 ?tab=：分区不是独立的类型化路由，但需要让刷新与前进/后退恢复当前分区。
		void goto(consoleTabHref(base, tab), { reset: false });
	}

	$effect(() => {
		if (!auth.loading && !auth.user) {
			void goto(resolve('/(admin-auth)/login'), { replaceState: true });
		}
	});
</script>

<svelte:head>
	<title>管理控制台 · 平台管理员</title>
</svelte:head>

{#snippet tabIcon(id: ConsoleTab)}
	{#if id === 'overview'}
		<LayoutDashboardIcon class="size-4 shrink-0" />
	{:else if id === 'tenants'}
		<Building2Icon class="size-4 shrink-0" />
	{:else if id === 'ai'}
		<BotIcon class="size-4 shrink-0" />
	{:else if id === 'files'}
		<FileStackIcon class="size-4 shrink-0" />
	{:else if id === 'audit'}
		<ScrollTextIcon class="size-4 shrink-0" />
	{:else}
		<UserCogIcon class="size-4 shrink-0" />
	{/if}
{/snippet}

{#if auth.loading}
	<div class="mx-auto flex w-full max-w-7xl flex-col gap-4 px-4 py-10">
		<Skeleton class="h-9 w-64" />
		<div class="grid gap-6 lg:grid-cols-[14rem_minmax(0,1fr)]">
			<Skeleton class="hidden h-64 w-full lg:block" />
			<div class="grid gap-4 sm:grid-cols-2">
				<Skeleton class="h-96 w-full" />
				<Skeleton class="h-64 w-full" />
			</div>
		</div>
	</div>
{:else if !auth.user}
	<div class="flex min-h-[50svh] items-center justify-center gap-2 text-sm text-muted-foreground">
		<Spinner /> 正在前往登录页…
	</div>
{:else}
	<div class="mx-auto w-full max-w-7xl px-4 py-8 sm:py-10">
		<header class="mb-8 flex flex-wrap items-end justify-between gap-4">
			<div>
				<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
					Developer Console
				</p>
				<h1 class="mt-1 text-2xl font-semibold tracking-tight">
					你好，{auth.user.displayName || auth.user.email}
				</h1>
				<p class="mt-1 text-sm text-muted-foreground">
					开发者后台：租户运营、AI 网关、文件存储、审计事件与管理员账号。
				</p>
			</div>
			<Badge variant="default">平台管理员</Badge>
		</header>

		<div
			class="flex flex-col gap-6 lg:grid lg:grid-cols-[14rem_minmax(0,1fr)] lg:items-start lg:gap-8"
		>
			<aside class="lg:sticky lg:top-20">
				<nav
					class="flex gap-1 overflow-x-auto border-b pb-2 lg:flex-col lg:overflow-visible lg:border-r lg:border-b-0 lg:pr-4 lg:pb-0"
					aria-label="管理台分区"
				>
					{#each CONSOLE_TABS as tab (tab.id)}
						<button
							type="button"
							title={tab.description}
							aria-current={activeTab === tab.id ? 'page' : undefined}
							class="flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm whitespace-nowrap transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none {activeTab ===
							tab.id
								? 'bg-muted font-medium text-foreground'
								: 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'}"
							onclick={() => selectTab(tab.id)}
						>
							{@render tabIcon(tab.id)}
							{tab.label}
						</button>
					{/each}
				</nav>
			</aside>

			<section class="min-w-0" aria-live="polite">
				{#if activeTab === 'overview'}
					<AdminOverview onNavigate={selectTab} />
				{:else if activeTab === 'tenants'}
					<div class="flex flex-col gap-6">
						<AdminTenantsPanel />
						<AdminUsersPanel />
					</div>
				{:else if activeTab === 'ai'}
					<AdminAiPanel />
				{:else if activeTab === 'files'}
					<AdminFilesPanel />
				{:else if activeTab === 'audit'}
					<AdminAuditPanel />
				{:else}
					<AdminAccountsPanel />
				{/if}
			</section>
		</div>
	</div>
{/if}
