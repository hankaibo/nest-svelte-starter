<script lang="ts">
	import { resolve } from '$app/paths';
	import { goto } from '$app/navigation';
	import { toast } from 'svelte-sonner';
	import { authApi } from '#lib/api/auth.js';
	import { ApiError, errorMessage } from '#lib/api/client.js';
	import { auth } from '#lib/auth.svelte.js';
	import AuthShell from '#lib/components/auth-shell.svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import * as Field from '#lib/components/ui/field/index.js';

	let displayName = $state('');
	let email = $state('');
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
			const user = await authApi.signUp({
				email,
				password,
				displayName: displayName.trim() || undefined
			});
			auth.setUser(user);
			toast.success('注册成功，验证邮件已发送');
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

<AuthShell title="创建账号" description="注册后会向你的邮箱发送一封验证邮件。">
	<form class="flex flex-col gap-5" onsubmit={handleSubmit} novalidate>
		<Field.Group>
			<Field.Field data-invalid={Boolean(fieldErrors.displayName)}>
				<Field.Label for="displayName">昵称（可选）</Field.Label>
				<Input
					id="displayName"
					name="displayName"
					autocomplete="nickname"
					placeholder="Ada Lovelace"
					bind:value={displayName}
				/>
				{#if fieldErrors.displayName}
					<Field.Error>{fieldErrors.displayName}</Field.Error>
				{/if}
			</Field.Field>

			<Field.Field data-invalid={Boolean(fieldErrors.email)}>
				<Field.Label for="email">邮箱</Field.Label>
				<Input
					id="email"
					name="email"
					type="email"
					autocomplete="email"
					placeholder="you@example.com"
					bind:value={email}
					aria-invalid={Boolean(fieldErrors.email)}
					required
				/>
				{#if fieldErrors.email}
					<Field.Error>{fieldErrors.email}</Field.Error>
				{/if}
			</Field.Field>

			<Field.Field data-invalid={Boolean(fieldErrors.password)}>
				<Field.Label for="password">密码</Field.Label>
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
				<Field.Label for="confirmPassword">确认密码</Field.Label>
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
			{submitting ? '正在创建…' : '创建账号'}
		</Button>

		<p class="text-center text-sm text-muted-foreground">
			已经有账号？
			<a
				href={resolve('/(auth)/login')}
				class="font-medium text-foreground underline-offset-4 hover:underline"
			>
				登录
			</a>
		</p>
	</form>
</AuthShell>
