<script lang="ts">
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { toast } from 'svelte-sonner';
	import { authApi } from '#lib/api/auth.js';
	import { errorMessage } from '#lib/api/client.js';
	import { auth } from '#lib/auth.svelte.js';
	import AuthShell from '#lib/components/auth-shell.svelte';
	import { Alert, AlertDescription, AlertTitle } from '#lib/components/ui/alert/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Spinner } from '#lib/components/ui/spinner/index.js';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';

	let status = $state<'pending' | 'error'>('pending');
	let message = $state('');

	onMount(async () => {
		const token = page.url.searchParams.get('token');
		if (!token) {
			status = 'error';
			message = '链接缺少登录令牌，请重新发送魔法链接。';
			return;
		}
		try {
			const user = await authApi.consumeMagicLink(token);
			auth.setUser(user);
			toast.success('登录成功');
			await goto(resolve('/(app)/dashboard'), { replaceState: true });
		} catch (error) {
			// Browser binding failures and expired links land here.
			status = 'error';
			message = errorMessage(error);
		}
	});
</script>

<AuthShell title="魔法链接登录">
	{#if status === 'pending'}
		<div class="flex items-center gap-3 text-sm text-muted-foreground">
			<Spinner /> 正在登录，请稍候…
		</div>
	{:else}
		<div class="flex flex-col gap-4">
			<Alert variant="destructive">
				<TriangleAlertIcon />
				<AlertTitle>无法登录</AlertTitle>
				<AlertDescription>{message}</AlertDescription>
			</Alert>
			<Button href="/login" class="w-full">重新获取登录链接</Button>
		</div>
	{/if}
</AuthShell>
