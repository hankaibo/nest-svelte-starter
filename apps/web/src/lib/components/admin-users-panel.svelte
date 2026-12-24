<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { adminApi } from '#lib/api/admin.js';
	import { ApiError, errorMessage } from '#lib/api/client.js';
	import type { AdminUserRecord } from '#lib/api/types.js';
	import { auth } from '#lib/auth.svelte.js';
	import { formatDate } from '#lib/redirect.js';
	import * as Avatar from '#lib/components/ui/avatar/index.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Card from '#lib/components/ui/card/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import { Spinner } from '#lib/components/ui/spinner/index.js';
	import SearchIcon from '@lucide/svelte/icons/search';
	import ShieldIcon from '@lucide/svelte/icons/shield';
	import ShieldOffIcon from '@lucide/svelte/icons/shield-off';
	import UserCheckIcon from '@lucide/svelte/icons/user-check';
	import UserXIcon from '@lucide/svelte/icons/user-x';
	import XIcon from '@lucide/svelte/icons/x';

	const PAGE_SIZE = 20;

	let users = $state<AdminUserRecord[]>([]);
	let total = $state(0);
	let pageNumber = $state(1);
	let hasNextPage = $state(false);
	let loading = $state(true);
	let loadError = $state('');
	let forbidden = $state(false);

	let searchInput = $state('');
	let activeSearch = $state('');
	let busyId = $state<string | null>(null);

	const isAdmin = $derived(auth.user?.roles.includes('admin') ?? false);

	function isDisabled(user: AdminUserRecord): boolean {
		return user.disabledAt !== null;
	}

	function userInitials(user: AdminUserRecord): string {
		return (user.displayName || user.email || '?').trim().slice(0, 2).toUpperCase();
	}

	function roleLabel(roles: readonly string[]): string {
		return roles.includes('admin') ? '管理员' : '普通用户';
	}

	async function loadUsers() {
		loading = true;
		loadError = '';
		forbidden = false;
		try {
			const data = await adminApi.listUsers({
				page: pageNumber,
				limit: PAGE_SIZE,
				search: activeSearch || undefined
			});
			users = data.data;
			total = data.total;
			hasNextPage = data.hasNextPage;
		} catch (error) {
			if (error instanceof ApiError && error.status === 403) {
				forbidden = true;
				users = [];
				return;
			}
			loadError = errorMessage(error);
		} finally {
			loading = false;
		}
	}

	function applySearch(event: SubmitEvent) {
		event.preventDefault();
		pageNumber = 1;
		activeSearch = searchInput.trim();
		void loadUsers();
	}

	function clearSearch() {
		searchInput = '';
		activeSearch = '';
		pageNumber = 1;
		void loadUsers();
	}

	async function toggleAdmin(user: AdminUserRecord) {
		const makeAdmin = !user.roles.includes('admin');
		const label = makeAdmin ? '设为管理员' : '取消管理员';
		if (!confirm(`确认将 ${user.email} ${label}？`)) return;
		busyId = user.id;
		try {
			const updated = await adminApi.updateRoles(user.id, {
				roles: makeAdmin ? ['user', 'admin'] : ['user']
			});
			users = users.map((item) => (item.id === updated.id ? updated : item));
			if (auth.user?.id === updated.id) {
				auth.setUser({ ...auth.user, roles: updated.roles });
			}
			toast.success(`已${label}`);
		} catch (error) {
			toast.error(errorMessage(error));
		} finally {
			busyId = null;
		}
	}

	async function toggleDisabled(user: AdminUserRecord) {
		const disable = !isDisabled(user);
		const label = disable ? '禁用' : '启用';
		if (!confirm(`确认${label} ${user.email}？${disable ? '该用户现有会话将失效。' : ''}`)) return;
		busyId = user.id;
		try {
			const updated = await adminApi.setStatus(user.id, { disabled: disable });
			users = users.map((item) => (item.id === updated.id ? updated : item));
			toast.success(`已${label}`);
		} catch (error) {
			toast.error(errorMessage(error));
		} finally {
			busyId = null;
		}
	}

	onMount(() => {
		void loadUsers();
	});
</script>

<Card.Root>
	<Card.Header class="gap-4">
		<div class="flex flex-wrap items-start justify-between gap-3">
			<div>
				<Card.Title class="text-xl">用户管理</Card.Title>
				<Card.Description>查看用户、调整角色与启用状态（仅管理员）。</Card.Description>
			</div>
			{#if !loading && !forbidden}
				<Badge variant="secondary">{total} 位用户</Badge>
			{/if}
		</div>

		<form class="flex gap-2" onsubmit={applySearch}>
			<div class="relative flex-1">
				<SearchIcon
					class="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
				/>
				<Input bind:value={searchInput} placeholder="按邮箱或昵称搜索…" class="pl-8" />
			</div>
			<Button type="submit" variant="outline">搜索</Button>
			{#if activeSearch}
				<Button
					type="button"
					variant="ghost"
					size="icon"
					aria-label="清除搜索"
					onclick={clearSearch}
				>
					<XIcon />
				</Button>
			{/if}
		</form>
	</Card.Header>

	<Card.Content class="flex flex-col gap-3">
		{#if loading}
			{#each Array.from({ length: 5 }, (_, i) => i) as i (i)}
				<Skeleton class="h-14 w-full" />
			{/each}
		{:else if forbidden || !isAdmin}
			<div
				class="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground"
			>
				需要管理员权限才能访问用户管理。
			</div>
		{:else if loadError}
			<div class="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-6 text-sm">
				<p class="font-medium text-destructive">加载失败</p>
				<p class="mt-1 text-muted-foreground">{loadError}</p>
				<Button variant="outline" size="sm" class="mt-3" onclick={loadUsers}>重试</Button>
			</div>
		{:else if users.length === 0}
			<div
				class="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground"
			>
				{activeSearch ? '没有匹配的用户。' : '暂无用户。'}
			</div>
		{:else}
			<div class="overflow-x-auto">
				<table class="w-full min-w-[720px] text-sm">
					<thead>
						<tr class="border-b text-left text-muted-foreground">
							<th class="px-2 py-2 font-medium">用户</th>
							<th class="px-2 py-2 font-medium">角色</th>
							<th class="px-2 py-2 font-medium">状态</th>
							<th class="px-2 py-2 font-medium">创建时间</th>
							<th class="px-2 py-2 text-right font-medium">操作</th>
						</tr>
					</thead>
					<tbody>
						{#each users as user (user.id)}
							<tr class="border-b last:border-0">
								<td class="px-2 py-3">
									<div class="flex items-center gap-2.5">
										<Avatar.Root class="size-8">
											{#if user.avatarUrl}
												<Avatar.Image src={user.avatarUrl} alt="头像" />
											{/if}
											<Avatar.Fallback class="text-xs">{userInitials(user)}</Avatar.Fallback>
										</Avatar.Root>
										<div class="min-w-0">
											<div class="font-medium">{user.displayName || '未设置昵称'}</div>
											<div class="truncate text-xs text-muted-foreground">{user.email}</div>
										</div>
									</div>
								</td>
								<td class="px-2 py-3">
									<Badge variant={user.roles.includes('admin') ? 'default' : 'secondary'}>
										{roleLabel(user.roles)}
									</Badge>
								</td>
								<td class="px-2 py-3">
									<Badge variant={isDisabled(user) ? 'destructive' : 'outline'}>
										{isDisabled(user) ? '已禁用' : '正常'}
									</Badge>
								</td>
								<td class="px-2 py-3 text-muted-foreground">{formatDate(user.createdAt)}</td>
								<td class="px-2 py-3">
									<div class="flex justify-end gap-2">
										<Button
											variant="outline"
											size="sm"
											disabled={busyId === user.id}
											onclick={() => toggleAdmin(user)}
										>
											{#if busyId === user.id}
												<Spinner class="size-3.5" />
											{:else if user.roles.includes('admin')}
												<ShieldOffIcon class="size-3.5" />
											{:else}
												<ShieldIcon class="size-3.5" />
											{/if}
											{user.roles.includes('admin') ? '取消管理员' : '设为管理员'}
										</Button>
										<Button
											variant={isDisabled(user) ? 'secondary' : 'outline'}
											size="sm"
											disabled={busyId === user.id}
											onclick={() => toggleDisabled(user)}
										>
											{#if busyId === user.id}
												<Spinner class="size-3.5" />
											{:else if isDisabled(user)}
												<UserCheckIcon class="size-3.5" />
											{:else}
												<UserXIcon class="size-3.5" />
											{/if}
											{isDisabled(user) ? '启用' : '禁用'}
										</Button>
									</div>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</Card.Content>

	{#if !loading && !forbidden && !loadError && (pageNumber > 1 || hasNextPage)}
		<Card.Footer class="justify-between border-t">
			<p class="text-sm text-muted-foreground">第 {pageNumber} 页</p>
			<div class="flex gap-2">
				<Button
					variant="outline"
					size="sm"
					disabled={pageNumber <= 1}
					onclick={() => {
						pageNumber -= 1;
						void loadUsers();
					}}
				>
					上一页
				</Button>
				<Button
					variant="outline"
					size="sm"
					disabled={!hasNextPage}
					onclick={() => {
						pageNumber += 1;
						void loadUsers();
					}}
				>
					下一页
				</Button>
			</div>
		</Card.Footer>
	{/if}
</Card.Root>
