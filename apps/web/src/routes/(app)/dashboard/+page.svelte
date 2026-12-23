<script lang="ts">
	import { resolve } from '$app/paths';
	import { goto } from '$app/navigation';
	import { auth } from '#lib/auth.svelte.js';
	import AccountPanel from '#lib/components/account-panel.svelte';
	import NotesPanel from '#lib/components/notes-panel.svelte';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import { Spinner } from '#lib/components/ui/spinner/index.js';

	$effect(() => {
		if (!auth.loading && !auth.user) {
			// eslint-disable-next-line svelte/no-navigation-without-resolve -- resolve 结果后拼接了运行时 query
			void goto(resolve('/(auth)/login') + '?redirect=/dashboard', { replaceState: true });
		}
	});
</script>

<svelte:head>
	<title>仪表盘 · Nest × Svelte Starter</title>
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
					你好，{auth.user.displayName || auth.user.email.split('@')[0]}
				</h1>
				<p class="mt-1 text-sm text-muted-foreground">
					这里是你登录后的示例工作台：笔记 CRUD、账号资料与会话管理。
				</p>
			</div>
			<div class="flex items-center gap-2">
				<Badge variant={auth.user.emailVerified ? 'default' : 'outline'}>
					{auth.user.emailVerified ? '邮箱已验证' : '邮箱未验证'}
				</Badge>
				<Badge variant="secondary">{auth.user.roles.join(' / ')}</Badge>
			</div>
		</div>

		<div class="grid items-start gap-6 lg:grid-cols-[1fr_20rem]">
			<NotesPanel />
			<AccountPanel />
		</div>
	</div>
{/if}
