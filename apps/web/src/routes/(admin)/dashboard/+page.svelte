<script lang="ts">
	import { resolve } from '$app/paths';
	import { goto } from '$app/navigation';
	import { auth } from '#lib/auth.svelte.js';
	import AdminAiPanel from '#lib/components/admin-ai-panel.svelte';
	import AdminTenantsPanel from '#lib/components/admin-tenants-panel.svelte';
	import AdminUsersPanel from '#lib/components/admin-users-panel.svelte';
	import { CONSOLE_PLACEHOLDER_SECTIONS } from '#lib/admin-console-sections.js';
	import type { HealthResult } from '#lib/api/types.js';
	import { adminApi } from '#lib/api/admin.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import { Spinner } from '#lib/components/ui/spinner/index.js';
	import * as Card from '#lib/components/ui/card/index.js';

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
		<div class="mb-8 flex flex-wrap items-end justify-between gap-4">
			<div>
				<h1 class="text-2xl font-semibold tracking-tight">
					你好，{auth.user.displayName || auth.user.email}
				</h1>
				<p class="mt-1 text-sm text-muted-foreground">开发者后台：平台管理员与租户运营信息。</p>
			</div>
			<div class="flex items-center gap-2">
				<Badge variant="default">平台管理员</Badge>
			</div>
		</div>

		<div class="mb-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
			<Card.Root class="w-full">
				<Card.Header>
					<Card.Title class="text-sm">平台健康</Card.Title>
				</Card.Header>
				<Card.Content>
					{#if healthLoading}
						<Spinner class="size-4" />
					{:else if health}
						<p class="text-sm">status: {health.status} · database: {health.database}</p>
					{:else if healthError}
						<p class="text-sm text-destructive">{healthError}</p>
					{:else}
						<p class="text-sm text-muted-foreground">未加载</p>
					{/if}
				</Card.Content>
			</Card.Root>
			{#each CONSOLE_PLACEHOLDER_SECTIONS as section (section.title)}
				<Card.Root class="w-full">
					<Card.Header>
						<Card.Title class="text-sm">{section.title}</Card.Title>
					</Card.Header>
					<Card.Content>
						<p class="text-xs text-muted-foreground">{section.description}</p>
						<p class="mt-1 font-mono text-xs text-muted-foreground">
							{section.endpoints.join('，')}
						</p>
					</Card.Content>
				</Card.Root>
			{/each}
		</div>

		<div class="grid items-start gap-6 lg:grid-cols-[1fr_20rem]">
			<AdminTenantsPanel />
			<AdminUsersPanel />
		</div>

		<AdminAiPanel />
	</div>
{/if}
