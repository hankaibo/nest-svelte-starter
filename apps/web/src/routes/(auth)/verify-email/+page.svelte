<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { toast } from 'svelte-sonner';
	import { authApi } from '#lib/api/auth.js';
	import { errorMessage } from '#lib/api/client.js';
	import { auth } from '#lib/auth.svelte.js';
	import AuthShell from '#lib/components/auth-shell.svelte';
	import { Alert, AlertDescription, AlertTitle } from '#lib/components/ui/alert/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Spinner } from '#lib/components/ui/spinner/index.js';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';

	let status = $state<'pending' | 'success' | 'error'>('pending');
	let message = $state('');
	let resending = $state(false);

	onMount(async () => {
		const token = page.url.searchParams.get('token');
		if (!token) {
			status = 'error';
			message = '链接缺少验证令牌，请重新发送验证邮件。';
			return;
		}
		try {
			const result = await authApi.verifyEmail(token);
			message = result.email;
			status = 'success';
			toast.success('邮箱验证成功');
			await auth.refresh();
		} catch (error) {
			message = errorMessage(error);
			status = 'error';
		}
	});

	async function resend() {
		resending = true;
		try {
			await authApi.sendVerification();
			toast.success('新的验证邮件已发送');
		} catch (error) {
			toast.error(errorMessage(error));
		} finally {
			resending = false;
		}
	}
</script>

<AuthShell title="验证邮箱">
	{#if status === 'pending'}
		<div class="flex items-center gap-3 text-sm text-muted-foreground">
			<Spinner /> 正在验证，请稍候…
		</div>
	{:else if status === 'success'}
		<div class="flex flex-col gap-4">
			<Alert>
				<CircleCheckIcon />
				<AlertTitle>验证成功</AlertTitle>
				<AlertDescription>{message} 已完成验证。</AlertDescription>
			</Alert>
			<Button href={auth.user ? '/dashboard' : '/login'} class="w-full">
				{auth.user ? '前往仪表盘' : '去登录'}
			</Button>
		</div>
	{:else}
		<div class="flex flex-col gap-4">
			<Alert variant="destructive">
				<TriangleAlertIcon />
				<AlertTitle>验证失败</AlertTitle>
				<AlertDescription>{message}</AlertDescription>
			</Alert>
			{#if auth.user}
				<Button variant="outline" disabled={resending} onclick={resend}>
					{resending ? '正在发送…' : '重新发送验证邮件'}
				</Button>
			{/if}
			<Button href="/login" variant="ghost" class="w-full">返回登录</Button>
		</div>
	{/if}
</AuthShell>
