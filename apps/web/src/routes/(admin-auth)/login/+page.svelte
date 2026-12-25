<script lang="ts">
	import { resolve } from '$app/paths';
	import { goto } from '$app/navigation';
	import { toast } from 'svelte-sonner';
	import { adminAuthApi } from '#lib/api/admin-auth.js';
	import { ApiError, errorMessage } from '#lib/api/client.js';
	import { auth } from '#lib/auth.svelte.js';
	import AuthShell from '#lib/components/auth-shell.svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import * as Field from '#lib/components/ui/field/index.js';

	let email = $state('');
	let password = $state('');
	let submitting = $state(false);
	let formError = $state('');
	let fieldErrors = $state<Record<string, string>>({});

	async function handleSubmit(event: SubmitEvent) {
		event.preventDefault();
		formError = '';
		fieldErrors = {};
		submitting = true;
		try {
			const result = await adminAuthApi.signIn({ email, password });
			auth.setUser(result.user);
			toast.success(`欢迎回来，${result.user.displayName || result.user.email}`);
			await goto(resolve('/(admin)/dashboard'));
		} catch (error) {
			if (error instanceof ApiError) {
				fieldErrors = error.errors ?? {};
				formError = error.status === 401 ? '邮箱或密码错误' : errorMessage(error);
			} else {
				formError = errorMessage(error);
			}
		} finally {
			submitting = false;
		}
	}
</script>

<svelte:head>
	<title>平台管理员登录 · iOS SaaS 控制台</title>
</svelte:head>

<AuthShell
	title="平台管理员登录"
	description="仅用于开发者后台；iOS 终端用户通过 Sign in with Apple 登录，不在此处认证。"
>
	<form class="flex flex-col gap-5" onsubmit={handleSubmit} novalidate>
		<Field.Group>
			<Field.Field data-invalid={Boolean(fieldErrors.email)}>
				<Field.Label for="email">邮箱</Field.Label>
				<Input
					id="email"
					name="email"
					type="email"
					autocomplete="username"
					placeholder="admin@example.com"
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
					autocomplete="current-password"
					bind:value={password}
					aria-invalid={Boolean(fieldErrors.password)}
					required
				/>
				{#if fieldErrors.password}
					<Field.Error>{fieldErrors.password}</Field.Error>
				{/if}
			</Field.Field>
		</Field.Group>

		{#if formError}
			<p role="alert" class="text-sm text-destructive">{formError}</p>
		{/if}

		<Button type="submit" disabled={submitting} class="w-full">
			{submitting ? '正在登录…' : '登录控制台'}
		</Button>
	</form>
</AuthShell>
