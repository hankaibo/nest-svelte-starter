<script lang="ts">
	import { resolve } from '$app/paths';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { toast } from 'svelte-sonner';
	import { authApi } from '#lib/api/auth.js';
	import { ApiError, errorMessage } from '#lib/api/client.js';
	import { auth } from '#lib/auth.svelte.js';
	import AuthShell from '#lib/components/auth-shell.svelte';
	import { Alert, AlertDescription, AlertTitle } from '#lib/components/ui/alert/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import * as Field from '#lib/components/ui/field/index.js';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';

	const token = $derived(page.url.searchParams.get('token') ?? '');

	let password = $state('');
	let confirmPassword = $state('');
	let submitting = $state(false);
	let formError = $state('');
	let fieldErrors = $state<Record<string, string>>({});

	async function handleSubmit(event: SubmitEvent) {
		event.preventDefault();
		formError = '';
		fieldErrors = {};

		if (password.length < 8) {
			fieldErrors = { password: '密码至少需要 8 个字符' };
			return;
		}
		if (password !== confirmPassword) {
			fieldErrors = { confirmPassword: '两次输入的密码不一致' };
			return;
		}

		submitting = true;
		try {
			const user = await authApi.resetPassword({ token, password });
			auth.setUser(user);
			toast.success('密码已更新，并已自动登录');
			await goto(resolve('/(app)/dashboard'));
		} catch (error) {
			if (error instanceof ApiError) {
				fieldErrors = error.errors ?? {};
			}
			formError = errorMessage(error);
		} finally {
			submitting = false;
		}
	}
</script>

<AuthShell title="设置新密码">
	{#if !token}
		<div class="flex flex-col gap-4">
			<Alert variant="destructive">
				<TriangleAlertIcon />
				<AlertTitle>链接不完整</AlertTitle>
				<AlertDescription>缺少重置令牌，请重新申请一封重置邮件。</AlertDescription>
			</Alert>
			<Button href="/forgot-password" class="w-full">重新申请</Button>
		</div>
	{:else}
		<form class="flex flex-col gap-5" onsubmit={handleSubmit} novalidate>
			<Field.Group>
				<Field.Field data-invalid={Boolean(fieldErrors.password)}>
					<Field.Label for="password">新密码</Field.Label>
					<Input
						id="password"
						name="password"
						type="password"
						autocomplete="new-password"
						placeholder="至少 8 个字符"
						bind:value={password}
						aria-invalid={Boolean(fieldErrors.password)}
						required
					/>
					{#if fieldErrors.password}
						<Field.Error>{fieldErrors.password}</Field.Error>
					{/if}
				</Field.Field>

				<Field.Field data-invalid={Boolean(fieldErrors.confirmPassword)}>
					<Field.Label for="confirmPassword">确认新密码</Field.Label>
					<Input
						id="confirmPassword"
						name="confirmPassword"
						type="password"
						autocomplete="new-password"
						bind:value={confirmPassword}
						aria-invalid={Boolean(fieldErrors.confirmPassword)}
						required
					/>
					{#if fieldErrors.confirmPassword}
						<Field.Error>{fieldErrors.confirmPassword}</Field.Error>
					{/if}
				</Field.Field>
			</Field.Group>

			{#if formError}
				<p role="alert" class="text-sm text-destructive">{formError}</p>
			{/if}

			<Button type="submit" disabled={submitting} class="w-full">
				{submitting ? '正在保存…' : '保存新密码并登录'}
			</Button>
		</form>
	{/if}
</AuthShell>
