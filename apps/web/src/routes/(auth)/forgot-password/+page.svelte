<script lang="ts">
	import { resolve } from '$app/paths';
	import { authApi } from '#lib/api/auth.js';
	import { errorMessage } from '#lib/api/client.js';
	import AuthShell from '#lib/components/auth-shell.svelte';
	import { Alert, AlertDescription, AlertTitle } from '#lib/components/ui/alert/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import * as Field from '#lib/components/ui/field/index.js';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';

	let email = $state('');
	let submitting = $state(false);
	let sent = $state(false);
	let formError = $state('');

	async function handleSubmit(event: SubmitEvent) {
		event.preventDefault();
		formError = '';
		submitting = true;
		try {
			await authApi.forgotPassword(email);
			sent = true;
		} catch (error) {
			formError = errorMessage(error);
		} finally {
			submitting = false;
		}
	}
</script>

<AuthShell title="找回密码" description="填写注册邮箱，我们会发送一封重置密码的邮件。">
	{#if sent}
		<div class="flex flex-col gap-4">
			<Alert>
				<CircleCheckIcon />
				<AlertTitle>请查收邮件</AlertTitle>
				<AlertDescription>
					如果该邮箱已注册，你会收到一封包含重置链接的邮件。开发环境可在 API 日志中查看链接。
				</AlertDescription>
			</Alert>
			<Button href="/login" variant="outline" class="w-full">返回登录</Button>
		</div>
	{:else}
		<form class="flex flex-col gap-5" onsubmit={handleSubmit} novalidate>
			<Field.Field>
				<Field.Label for="email">邮箱</Field.Label>
				<Input
					id="email"
					name="email"
					type="email"
					autocomplete="email"
					placeholder="you@example.com"
					bind:value={email}
					required
				/>
			</Field.Field>

			{#if formError}
				<p role="alert" class="text-sm text-destructive">{formError}</p>
			{/if}

			<Button type="submit" disabled={submitting} class="w-full">
				{submitting ? '正在发送…' : '发送重置链接'}
			</Button>

			<p class="text-center text-sm text-muted-foreground">
				想起来了？
				<a
					href={resolve('/(auth)/login')}
					class="font-medium text-foreground underline-offset-4 hover:underline"
				>
					返回登录
				</a>
			</p>
		</form>
	{/if}
</AuthShell>
