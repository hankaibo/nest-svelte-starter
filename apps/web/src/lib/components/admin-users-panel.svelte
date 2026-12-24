<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { adminApi } from '#lib/api/admin.js';
	import { errorMessage } from '#lib/api/client.js';
	import type { AdminTenantUser, AdminUserDetail } from '#lib/api/types.js';
	import { formatDate } from '#lib/redirect.js';
	import * as Avatar from '#lib/components/ui/avatar/index.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Card from '#lib/components/ui/card/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import { Spinner } from '#lib/components/ui/spinner/index.js';
	import SearchIcon from '@lucide/svelte/icons/search';
	import UserCheckIcon from '@lucide/svelte/icons/user-check';
	import UserXIcon from '@lucide/svelte/icons/user-x';
	import XIcon from '@lucide/svelte/icons/x';

	const PAGE_SIZE = 20;

	let users = $state<AdminTenantUser[]>([]);
	let total = $state(0);
	let pageNumber = $state(1);
	let hasNextPage = $state(false);
	let loading = $state(true);
	let loadError = $state('');

	let searchInput = $state('');
	let activeSearch = $state('');
	let busyId = $state<string | null>(null);
	let detail = $state<AdminUserDetail | null>(null);
	let detailId = $state<string | null>(null);
	let detailLoading = $state(false);

	const isDisabled = (user: AdminTenantUser) => user.disabledAt !== null;
	const initials = (user: AdminTenantUser) =>
		(user.displayName || '?').trim().slice(0, 2).toUpperCase();

	async function loadUsers() {
		loading = true;
		loadError = '';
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
			users = [];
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

	async function toggleDisabled(user: AdminTenantUser) {
		const disable = !isDisabled(user);
		const label = disable ? '禁用' : '启用';
		if (
			!confirm(
				`确认${label}用户「${user.displayName || user.id}」？${disable ? '其刷新令牌将失效。' : ''}`
			)
		) {
			return;
		}
		busyId = user.id;
		try {
			await adminApi.setUserStatus(user.id, { disabled: disable });
			toast.success(`已${label}`);
			await loadUsers();
			if (detailId === user.id) {
				detail = null;
				detailId = null;
			}
		} catch (error) {
			toast.error(errorMessage(error));
		} finally {
			busyId = null;
		}
	}

	async function showDetail(id: string) {
		if (detailId === id) {
			detail = null;
			detailId = null;
			return;
		}
		detailId = id;
		detailLoading = true;
		detail = null;
		try {
			detail = await adminApi.getUser(id);
		} catch (error) {
			toast.error(errorMessage(error));
		} finally {
			detailLoading = false;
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
				<Card.Title class="text-xl">租户用户</Card.Title>
				<Card.Description>查看 Sign in with Apple 用户，管理启用状态。</Card.Description>
			</div>
			{#if !loading && !loadError}
				<Badge variant="secondary">{total} 位用户</Badge>
			{/if}
		</div>

		<form class="flex gap-2" onsubmit={applySearch}>
			<div class="relative flex-1">
				<SearchIcon
					class="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
				/>
				<Input bind:value={searchInput} placeholder="按昵称搜索…" class="pl-8" />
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
				{activeSearch ? '没有匹配的用户。' : '暂无租户用户；iOS 端通过 Apple 登录后会出现在这里。'}
			</div>
		{:else}
			<div class="overflow-x-auto">
				<table class="w-full min-w-[720px] text-sm">
					<thead>
						<tr class="border-b text-left text-muted-foreground">
							<th class="px-2 py-2 font-medium">用户</th>
							<th class="px-2 py-2 font-medium">所属租户</th>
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
											<Avatar.Fallback class="text-xs">{initials(user)}</Avatar.Fallback>
										</Avatar.Root>
										<div class="min-w-0">
											<div class="font-medium">{user.displayName || '未设置昵称'}</div>
											<div class="truncate font-mono text-xs text-muted-foreground">{user.id}</div>
										</div>
									</div>
								</td>
								<td class="px-2 py-3">
									<Badge variant="secondary">{user.tenantCount} 个租户</Badge>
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
											variant="ghost"
											size="sm"
											disabled={detailLoading && detailId === user.id}
											onclick={() => showDetail(user.id)}
										>
											{detailId === user.id ? '收起详情' : '详情'}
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
							{#if detailId === user.id}
								<tr class="bg-muted/40">
									<td colspan="5" class="px-4 py-3 text-xs">
										{#if detailLoading}
											<div class="flex items-center gap-2 text-muted-foreground">
												<Spinner class="size-3.5" /> 正在读取详情…
											</div>
										{:else if detail}
											<div class="grid gap-2 sm:grid-cols-2">
												<div>
													<p class="font-medium">所属租户（{detail.memberships.length}）</p>
													{#if detail.memberships.length === 0}
														<p class="text-muted-foreground">尚未加入任何租户</p>
													{:else}
														<ul class="mt-1 space-y-1">
															{#each detail.memberships as membership (membership.id)}
																<li>
																	{membership.tenantName}
																	<span class="font-mono text-muted-foreground">
																		({membership.tenantId.slice(0, 8)}…)
																	</span>
																	· {membership.role} · {membership.status}
																</li>
															{/each}
														</ul>
													{/if}
												</div>
												<div class="grid gap-2">
													<p>
														Apple 身份：{detail.identities
															.map((item) => `${item.provider}:${item.providerSubject}`)
															.join('、') || '无'}
													</p>
													<p>头像：{detail.avatarKey ?? '未设置'}</p>
												</div>
											</div>
										{/if}
									</td>
								</tr>
							{/if}
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</Card.Content>

	{#if !loading && !loadError && (pageNumber > 1 || hasNextPage)}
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
