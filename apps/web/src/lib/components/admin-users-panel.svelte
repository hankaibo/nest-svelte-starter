<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { adminApi } from '#lib/api/admin.js';
	import { errorMessage } from '#lib/api/client.js';
	import type { AdminTenantUser, AdminUserDetail } from '#lib/api/types.js';
	import { shortId } from '#lib/admin-insights.js';
	import { formatDate } from '#lib/redirect.js';
	import AdminEmptyState from '#lib/components/admin-empty-state.svelte';
	import AdminErrorState from '#lib/components/admin-error-state.svelte';
	import AdminPagination from '#lib/components/admin-pagination.svelte';
	import AdminPanelHeader from '#lib/components/admin-panel-header.svelte';
	import AdminSearchForm from '#lib/components/admin-search-form.svelte';
	import * as Avatar from '#lib/components/ui/avatar/index.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Card from '#lib/components/ui/card/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import { Spinner } from '#lib/components/ui/spinner/index.js';
	import RefreshCwIcon from '@lucide/svelte/icons/refresh-cw';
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
	let refreshing = $state(false);
	let busyId = $state<string | null>(null);
	let detail = $state<AdminUserDetail | null>(null);
	let detailId = $state<string | null>(null);
	let detailLoading = $state(false);
	let detailError = $state('');

	const isDisabled = (user: AdminTenantUser) => user.disabledAt !== null;
	const initials = (user: AdminTenantUser) =>
		(user.displayName || '?').trim().slice(0, 2).toUpperCase();
	const roleLabel: Record<string, string> = { owner: '所有者', admin: '管理员', member: '成员' };

	async function loadUsers(options: { silent?: boolean } = {}) {
		if (options.silent) refreshing = true;
		else loading = true;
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
			if (!options.silent) users = [];
			loadError = errorMessage(error);
		} finally {
			loading = false;
			refreshing = false;
		}
	}

	function applySearch() {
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
			await loadUsers({ silent: true });
			if (detailId === user.id) await loadDetail(user.id);
		} catch (error) {
			toast.error(errorMessage(error));
		} finally {
			busyId = null;
		}
	}

	async function loadDetail(id: string) {
		detail = await adminApi.getUser(id);
		detailError = '';
	}

	async function retryDetail() {
		if (!detailId) return;
		detailLoading = true;
		try {
			await loadDetail(detailId);
		} catch (error) {
			detailError = errorMessage(error);
		} finally {
			detailLoading = false;
		}
	}

	async function showDetail(id: string) {
		if (detailId === id) {
			closeDetail();
			return;
		}
		detailId = id;
		detail = null;
		detailError = '';
		detailLoading = true;
		try {
			await loadDetail(id);
		} catch (error) {
			detailError = errorMessage(error);
		} finally {
			detailLoading = false;
		}
	}

	function closeDetail() {
		detail = null;
		detailError = '';
		detailId = null;
	}

	onMount(() => {
		void loadUsers();
	});
</script>

<div class="flex flex-col gap-6">
	<Card.Root>
		<Card.Header>
			<AdminPanelHeader
				title="租户用户"
				description="查看 Sign in with Apple 用户、所属租户与启用状态。"
			>
				{#snippet badge()}
					{#if !loading && !loadError}
						<Badge variant="secondary">{total} 位用户</Badge>
					{/if}
				{/snippet}
				<AdminSearchForm
					bind:value={searchInput}
					placeholder="按昵称搜索…"
					ariaLabel="搜索用户"
					hasActiveFilter={Boolean(activeSearch)}
					onSubmit={applySearch}
					onClear={clearSearch}
				>
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={loading || refreshing}
						onclick={() => void loadUsers({ silent: true })}
					>
						{#if refreshing}
							<Spinner class="size-3.5" />
						{:else}
							<RefreshCwIcon class="size-3.5" />
						{/if}
						刷新
					</Button>
				</AdminSearchForm>
			</AdminPanelHeader>
		</Card.Header>

		<Card.Content class="flex flex-col gap-4">
			{#if loading}
				{#each Array.from({ length: 5 }, (_, i) => i) as i (i)}
					<Skeleton class="h-12 w-full" />
				{/each}
			{:else if loadError && users.length === 0}
				<AdminErrorState message={loadError} onRetry={() => loadUsers()} />
			{:else if users.length === 0}
				<AdminEmptyState
					message={activeSearch ? '没有匹配的用户。' : '暂无租户用户。'}
					hint={activeSearch ? undefined : 'iOS 端通过 Apple 登录后会出现在这里。'}
				/>
			{:else}
				{#if loadError}
					<p
						class="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
					>
						刷新失败：{loadError}（展示的是上次结果）
					</p>
				{/if}
				<div class="overflow-x-auto">
					<table class="w-full min-w-[720px] text-sm">
						<thead>
							<tr class="border-b text-left text-xs text-muted-foreground">
								<th class="px-2 py-2 font-medium">用户</th>
								<th class="px-2 py-2 font-medium">所属租户</th>
								<th class="px-2 py-2 font-medium">状态</th>
								<th class="px-2 py-2 font-medium">创建时间</th>
								<th class="px-2 py-2 text-right font-medium">操作</th>
							</tr>
						</thead>
						<tbody>
							{#each users as user (user.id)}
								<tr
									class="border-b transition-colors last:border-0 {detailId === user.id
										? 'bg-muted/50'
										: 'hover:bg-muted/30'}"
								>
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
												<div class="truncate font-mono text-xs text-muted-foreground">
													{shortId(user.id)}
												</div>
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
												variant={detailId === user.id ? 'secondary' : 'ghost'}
												size="sm"
												aria-expanded={detailId === user.id}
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
							{/each}
						</tbody>
					</table>
				</div>
				<AdminPagination
					page={pageNumber}
					{total}
					{hasNextPage}
					disabled={loading || refreshing}
					onPrev={() => {
						pageNumber -= 1;
						void loadUsers();
					}}
					onNext={() => {
						pageNumber += 1;
						void loadUsers();
					}}
				/>
			{/if}
		</Card.Content>
	</Card.Root>

	{#if detailId}
		<Card.Root class="scroll-mt-20">
			<Card.Header>
				<div class="flex flex-wrap items-start justify-between gap-3">
					<div class="min-w-0">
						<Card.Title class="text-lg">
							{detail ? detail.displayName || '未设置昵称' : '用户详情'}
						</Card.Title>
						<Card.Description class="mt-1 flex flex-wrap items-center gap-2">
							{#if detail}
								<span class="font-mono text-xs">{detail.id}</span>
								<Badge variant={detail.disabledAt ? 'destructive' : 'outline'}>
									{detail.disabledAt ? '已禁用' : '正常'}
								</Badge>
								<span class="text-xs">注册于 {formatDate(detail.createdAt)}</span>
							{:else}
								正在读取用户信息…
							{/if}
						</Card.Description>
					</div>
					<div class="flex gap-2">
						<Button
							variant="outline"
							size="sm"
							disabled={detailLoading}
							onclick={() => void retryDetail()}
						>
							<RefreshCwIcon class="size-3.5" /> 刷新
						</Button>
						<Button variant="ghost" size="icon-sm" aria-label="关闭详情" onclick={closeDetail}>
							<XIcon class="size-4" />
						</Button>
					</div>
				</div>
			</Card.Header>

			<Card.Content class="flex flex-col gap-6">
				{#if detailLoading}
					<Skeleton class="h-32 w-full" />
				{:else if detailError}
					<AdminErrorState message={detailError} onRetry={() => void retryDetail()} />
				{:else if detail}
					<section class="flex flex-col gap-2">
						<h3 class="text-sm font-medium">
							所属租户 <span class="text-muted-foreground">（{detail.memberships.length}）</span>
						</h3>
						{#if detail.memberships.length === 0}
							<AdminEmptyState message="尚未加入任何租户。" />
						{:else}
							<ul class="divide-y rounded-lg border text-sm">
								{#each detail.memberships as membership (membership.id)}
									<li class="flex flex-wrap items-center gap-2 px-3 py-2">
										<span class="font-medium">{membership.tenantName}</span>
										<Badge variant="secondary">
											{roleLabel[membership.role] ?? membership.role}
										</Badge>
										<Badge variant={membership.status === 'active' ? 'outline' : 'destructive'}>
											{membership.status === 'active' ? '正常' : '已停用'}
										</Badge>
										<span class="ml-auto font-mono text-xs text-muted-foreground">
											{shortId(membership.tenantId)}
										</span>
									</li>
								{/each}
							</ul>
						{/if}
					</section>

					<section class="grid gap-4 text-sm sm:grid-cols-2">
						<div class="rounded-lg border p-4">
							<h3 class="text-sm font-medium">登录身份</h3>
							{#if detail.identities.length === 0}
								<p class="mt-2 text-xs text-muted-foreground">无绑定身份。</p>
							{:else}
								<ul class="mt-2 flex flex-col gap-2">
									{#each detail.identities as identity, index (identity.providerSubject + index)}
										<li>
											<div class="flex items-center gap-2">
												<Badge variant="outline">{identity.provider}</Badge>
												{#if identity.email}
													<span class="truncate text-xs text-muted-foreground">
														{identity.email}
													</span>
												{/if}
											</div>
											<p class="mt-1 truncate font-mono text-xs text-muted-foreground">
												{identity.providerSubject}
											</p>
										</li>
									{/each}
								</ul>
							{/if}
						</div>
						<div class="rounded-lg border p-4">
							<h3 class="text-sm font-medium">头像</h3>
							<p class="mt-2 font-mono text-xs break-all text-muted-foreground">
								{detail.avatarKey ?? '未设置'}
							</p>
							{#if detail.disabledAt}
								<p class="mt-2 text-xs text-destructive">
									禁用时间：{formatDate(detail.disabledAt)}
								</p>
							{/if}
						</div>
					</section>
				{/if}
			</Card.Content>
		</Card.Root>
	{/if}
</div>
