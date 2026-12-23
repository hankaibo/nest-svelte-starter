<script lang="ts">
	import { resolve } from '$app/paths';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { toast } from 'svelte-sonner';
	import { authApi } from '#lib/api/auth.js';
	import { ApiError, errorMessage } from '#lib/api/client.js';
	import { auth } from '#lib/auth.svelte.js';
	import { safeRedirect } from '#lib/redirect.js';
	import AuthShell from '#lib/components/auth-shell.svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import * as Field from '#lib/components/ui/field/index.js';

	let email = $state('');
	let password = $state('');
	let submitting = $state(false);
	let sendingLink = $state(false);
	let formError = $state('');
	let fieldErrors = $state<Record<string, string>>({});

	async function handleSubmit(event: SubmitEvent) {
		event.preventDefault();
		formError = '';
		fieldErrors = {};
		submitting = true;
		try {
			const user = await authApi.signIn({ email, password });
			auth.setUser(user);
			toast.success(`欢迎回来，${user.displayName || user.email}`);
			// eslint-disable-next-line svelte/no-navigation-without-resolve -- redirect 已经过 safeRedirect 校验，只允许站内路径
			await goto(safeRedirect(page.url.searchParams.get('redirect')));
		} catch (error) {
			if (error instanceof ApiError) {
				fieldErrors = error.errors ?? {};
			}
			formError = errorMessage(error);
		} finally {
			submitting = false;
		}
	}

	async function handleMagicLink() {
		if (!email.trim()) {
			formError = '请先填写邮箱，再发送登录链接';
			return;
		}
		formError = '';
		sendingLink = true;
		try {
			await authApi.requestMagicLink(email);
			toast.success('登录链接已发送，请查收邮箱（开发环境可在 API 日志中查看）');
		} catch (error) {
			formError = errorMessage(error);
		} finally {
			sendingLink = false;
		}
	}
</script>

<AuthShell title="登录" description="使用邮箱和密码登录，或改用一次性魔法链接。">
	<form class="flex flex-col gap-5" onsubmit={handleSubmit} novalidate>
		<Field.Group>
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
				<div class="flex items-center justify-between">
					<Field.Label for="password">密码</Field.Label>
					<a
						href={resolve('/(auth)/forgot-password')}
						class="text-xs text-muted-foreground hover:text-foreground"
					>
						忘记密码？
					</a>
				</div>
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
			{submitting ? '正在登录…' : '登录'}
		</Button>

		<div class="flex items-center gap-3 text-xs text-muted-foreground">
			<span class="h-px flex-1 bg-border"></span>
			或
			<span class="h-px flex-1 bg-border"></span>
		</div>

		<Button
			type="button"
			variant="outline"
			class="w-full"
			disabled={sendingLink}
			onclick={handleMagicLink}
		>
			{sendingLink ? '正在发送…' : '发送魔法链接'}
		</Button>

		<p class="text-center text-sm text-muted-foreground">
			还没有账号？
			<a
				href={resolve('/(auth)/register')}
				class="font-medium text-foreground underline-offset-4 hover:underline"
			>
				注册
			</a>
		</p>
	</form>
</AuthShell>
