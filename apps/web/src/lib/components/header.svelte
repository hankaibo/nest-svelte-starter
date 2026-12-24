<script lang="ts">
	import { resolve } from '$app/paths';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { toast } from 'svelte-sonner';
	import { auth } from '#lib/auth.svelte.js';
	import { errorMessage } from '#lib/api/client.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
	import * as Avatar from '#lib/components/ui/avatar/index.js';
	import Brand from './brand.svelte';
	import ThemeToggle from './theme-toggle.svelte';

	let loggingOut = $state(false);

	const initials = $derived(
		(auth.user?.displayName || auth.user?.email || '?').trim().slice(0, 2).toUpperCase()
	);

	const isActive = (href: string) =>
		href === '/' ? page.url.pathname === '/' : page.url.pathname.startsWith(href);

	async function handleLogout() {
		loggingOut = true;
		try {
			await auth.logout();
			toast.success('已退出登录');
			await goto(resolve('/'));
		} catch (error) {
			toast.error(errorMessage(error));
		} finally {
			loggingOut = false;
		}
	}
</script>

<header class="sticky top-0 z-40 border-b bg-background/80 backdrop-blur">
	<div class="mx-auto flex h-14 w-full max-w-6xl items-center gap-3 px-4">
		<a
			href={resolve('/')}
			class="flex items-center gap-2 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
		>
			<Brand />
			<span class="font-semibold tracking-tight">Nest × Svelte</span>
		</a>

		<nav class="ml-4 hidden items-center gap-1 text-sm sm:flex">
			<a
				href={resolve('/')}
				class="rounded-md px-3 py-1.5 transition-colors {isActive('/')
					? 'bg-muted font-medium'
					: 'text-muted-foreground hover:text-foreground'}"
			>
				首页
			</a>
			{#if auth.user}
				<a
					href={resolve('/(app)/dashboard')}
					class="rounded-md px-3 py-1.5 transition-colors {isActive('/dashboard')
						? 'bg-muted font-medium'
						: 'text-muted-foreground hover:text-foreground'}"
				>
					后台管理
				</a>
			{/if}
		</nav>

		<div class="ml-auto flex items-center gap-2">
			<ThemeToggle />

			{#if auth.user}
				<DropdownMenu.Root>
					<DropdownMenu.Trigger>
						<button
							type="button"
							class="rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
							aria-label="账户菜单"
						>
							<Avatar.Root class="size-8">
								{#if auth.user?.avatarUrl}
									<Avatar.Image src={auth.user.avatarUrl} alt="头像" />
								{/if}
								<Avatar.Fallback class="text-xs">{initials}</Avatar.Fallback>
							</Avatar.Root>
						</button>
					</DropdownMenu.Trigger>
					<DropdownMenu.Content align="end" class="w-56">
						<DropdownMenu.Label>
							<div class="flex flex-col">
								<span class="truncate font-medium">{auth.user.displayName || '未设置昵称'}</span>
								<span class="truncate text-xs font-normal text-muted-foreground">
									{auth.user.email}
								</span>
							</div>
						</DropdownMenu.Label>
						<DropdownMenu.Separator />
						<DropdownMenu.Item onSelect={() => goto(resolve('/(app)/dashboard'))}>
							后台管理
						</DropdownMenu.Item>
						<DropdownMenu.Item variant="destructive" disabled={loggingOut} onSelect={handleLogout}>
							{loggingOut ? '正在退出…' : '退出登录'}
						</DropdownMenu.Item>
					</DropdownMenu.Content>
				</DropdownMenu.Root>
			{:else}
				<Button href="/login" variant="ghost" size="sm">登录</Button>
				<Button href="/register" size="sm">免费注册</Button>
			{/if}
		</div>
	</div>
</header>
