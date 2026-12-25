<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { adminApi } from '#lib/api/admin.js';
	import { errorMessage } from '#lib/api/client.js';
	import type { AdminFileRecord, AdminFileSummary } from '#lib/api/types.js';
	import { isUuid, shortId } from '#lib/admin-insights.js';
	import { formatBytes, formatCount } from '#lib/entitlements.js';
	import { formatDate } from '#lib/redirect.js';
	import AdminEmptyState from '#lib/components/admin-empty-state.svelte';
	import AdminErrorState from '#lib/components/admin-error-state.svelte';
	import AdminPagination from '#lib/components/admin-pagination.svelte';
	import AdminPanelHeader from '#lib/components/admin-panel-header.svelte';
	import AdminSearchForm from '#lib/components/admin-search-form.svelte';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Card from '#lib/components/ui/card/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import { Spinner } from '#lib/components/ui/spinner/index.js';
	import RefreshCwIcon from '@lucide/svelte/icons/refresh-cw';

	const PAGE_SIZE = 20;

	let files = $state<AdminFileRecord[]>([]);
	let summary = $state<AdminFileSummary | null>(null);
	let total = $state(0);
	let pageNumber = $state(1);
	let hasNextPage = $state(false);
	let loading = $state(true);
	let refreshing = $state(false);
	let loadError = $state('');

	let searchInput = $state('');
	let activeSearch = $state('');
	let tenantInput = $state('');
	let activeTenantId = $state('');
	let purposeInput = $state('');
	let activePurpose = $state('');
	let statusFilter = $state<'' | 'active' | 'deleted'>('');
	let visibilityFilter = $state<'' | 'private' | 'public'>('');

	const hasActiveFilter = $derived(
		Boolean(activeSearch || activeTenantId || activePurpose || statusFilter || visibilityFilter)
	);

	async function loadFiles(options: { silent?: boolean } = {}) {
		if (options.silent) refreshing = true;
		else loading = true;
		loadError = '';
		try {
			const data = await adminApi.listAdminFiles({
				page: pageNumber,
				limit: PAGE_SIZE,
				search: activeSearch || undefined,
				tenantId: activeTenantId || undefined,
				purpose: activePurpose || undefined,
				status: statusFilter || undefined,
				visibility: visibilityFilter || undefined
			});
			files = data.data;
			total = data.total;
			hasNextPage = data.hasNextPage;
			summary = data.summary;
		} catch (error) {
			if (!options.silent) files = [];
			loadError = errorMessage(error);
		} finally {
			loading = false;
			refreshing = false;
		}
	}

	function applyFilters() {
		const tenantId = tenantInput.trim();
		if (tenantId && !isUuid(tenantId)) {
			toast.error('租户 ID 需为完整 UUID');
			return;
		}
		pageNumber = 1;
		activeSearch = searchInput.trim();
		activeTenantId = tenantId;
		activePurpose = purposeInput.trim();
		void loadFiles();
	}

	function resetFilters() {
		searchInput = '';
		activeSearch = '';
		tenantInput = '';
		activeTenantId = '';
		purposeInput = '';
		activePurpose = '';
		statusFilter = '';
		visibilityFilter = '';
		pageNumber = 1;
		void loadFiles();
	}

	function changeSelect() {
		pageNumber = 1;
		void loadFiles();
	}

	onMount(() => {
		void loadFiles();
	});
</script>

<Card.Root>
	<Card.Header>
		<AdminPanelHeader
			title="文件存储概览"
			description="跨租户查看文件元数据与容量占用（不展示私有文件内容）。"
		>
			{#snippet badge()}
				{#if summary && !loading && !loadError}
					<Badge variant="secondary">{formatCount(summary.activeCount)} 个活跃文件</Badge>
				{/if}
			{/snippet}

			{#if summary}
				<div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
					<div class="rounded-lg border px-3 py-2">
						<p class="text-xs text-muted-foreground">活跃文件</p>
						<p class="mt-1 text-lg font-semibold tabular-nums">
							{formatCount(summary.activeCount)}
						</p>
					</div>
					<div class="rounded-lg border px-3 py-2">
						<p class="text-xs text-muted-foreground">活跃存储占用</p>
						<p class="mt-1 text-lg font-semibold tabular-nums">
							{formatBytes(summary.activeBytes)}
						</p>
					</div>
					<div class="rounded-lg border px-3 py-2">
						<p class="text-xs text-muted-foreground">已删除（软删）</p>
						<p class="mt-1 text-lg font-semibold tabular-nums">
							{formatCount(summary.deletedCount)}
						</p>
					</div>
					<div class="rounded-lg border px-3 py-2">
						<p class="text-xs text-muted-foreground">涉及租户</p>
						<p class="mt-1 text-lg font-semibold tabular-nums">
							{formatCount(summary.tenantsWithActiveFiles)}
						</p>
					</div>
				</div>
			{/if}

			<AdminSearchForm
				bind:value={searchInput}
				placeholder="按租户名、slug、用途或上传者搜索…"
				ariaLabel="搜索文件"
				{hasActiveFilter}
				onSubmit={applyFilters}
				onClear={resetFilters}
			>
				<Input
					bind:value={tenantInput}
					class="h-8 w-44 font-mono text-xs"
					placeholder="租户 ID（UUID）"
					aria-label="按租户 ID 筛选"
				/>
				<Input
					bind:value={purposeInput}
					class="h-8 w-32 text-xs"
					placeholder="用途（purpose）"
					aria-label="按用途筛选"
				/>
				<select
					class="h-8 rounded-md border bg-background px-2 text-xs"
					aria-label="文件状态"
					bind:value={statusFilter}
					onchange={changeSelect}
				>
					<option value="">全部状态</option>
					<option value="active">active</option>
					<option value="deleted">deleted</option>
				</select>
				<select
					class="h-8 rounded-md border bg-background px-2 text-xs"
					aria-label="可见性"
					bind:value={visibilityFilter}
					onchange={changeSelect}
				>
					<option value="">全部可见性</option>
					<option value="private">private</option>
					<option value="public">public</option>
				</select>
				<Button
					type="button"
					variant="outline"
					size="sm"
					disabled={loading || refreshing}
					onclick={() => void loadFiles({ silent: true })}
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
			{#each Array.from({ length: 4 }, (_, i) => i) as i (i)}
				<Skeleton class="h-12 w-full" />
			{/each}
		{:else if loadError && files.length === 0}
			<AdminErrorState message={loadError} onRetry={() => loadFiles()} />
		{:else if files.length === 0}
			<AdminEmptyState message={hasActiveFilter ? '没有匹配的文件。' : '暂无租户上传文件。'} />
		{:else}
			{#if loadError}
				<p
					class="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
				>
					刷新失败：{loadError}（展示的是上次结果）
				</p>
			{/if}
			<div class="overflow-x-auto">
				<table class="w-full min-w-[820px] text-sm">
					<thead>
						<tr class="border-b text-left text-xs text-muted-foreground">
							<th class="px-2 py-2 font-medium">文件</th>
							<th class="px-2 py-2 font-medium">租户</th>
							<th class="px-2 py-2 font-medium">用途</th>
							<th class="px-2 py-2 font-medium">大小</th>
							<th class="px-2 py-2 font-medium">可见性</th>
							<th class="px-2 py-2 font-medium">状态</th>
							<th class="px-2 py-2 font-medium">上传者</th>
							<th class="px-2 py-2 font-medium">创建时间</th>
						</tr>
					</thead>
					<tbody>
						{#each files as file (file.id)}
							<tr class="border-b transition-colors last:border-0 hover:bg-muted/30">
								<td class="px-2 py-3">
									<div class="font-mono text-xs">{shortId(file.id)}</div>
									<div class="text-xs text-muted-foreground">{file.contentType}</div>
								</td>
								<td class="px-2 py-3">
									<div class="font-medium">{file.tenantName}</div>
									<div class="font-mono text-xs text-muted-foreground">
										{shortId(file.tenantId)}
									</div>
								</td>
								<td class="px-2 py-3">
									<Badge variant="outline">{file.purpose}</Badge>
								</td>
								<td class="px-2 py-3 whitespace-nowrap tabular-nums">
									{formatBytes(file.sizeBytes)}
								</td>
								<td class="px-2 py-3">
									<Badge variant={file.visibility === 'public' ? 'secondary' : 'outline'}>
										{file.visibility}
									</Badge>
								</td>
								<td class="px-2 py-3">
									<Badge variant={file.status === 'active' ? 'default' : 'destructive'}>
										{file.status === 'active' ? '活跃' : '已删除'}
									</Badge>
									{#if file.deletedAt}
										<div class="mt-1 text-xs text-muted-foreground">
											{formatDate(file.deletedAt)}
										</div>
									{/if}
								</td>
								<td class="px-2 py-3">
									{#if file.uploadedBy}
										<div>{file.uploaderName || '未设置昵称'}</div>
										<div class="font-mono text-xs text-muted-foreground">
											{shortId(file.uploadedBy)}
										</div>
									{:else}
										<span class="text-muted-foreground">已注销用户</span>
									{/if}
								</td>
								<td class="px-2 py-3 text-muted-foreground">{formatDate(file.createdAt)}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</Card.Content>

	{#if !loading && !loadError}
		<Card.Footer class="pt-0">
			<AdminPagination
				page={pageNumber}
				{total}
				{hasNextPage}
				disabled={refreshing}
				onPrev={() => {
					pageNumber -= 1;
					void loadFiles();
				}}
				onNext={() => {
					pageNumber += 1;
					void loadFiles();
				}}
			/>
		</Card.Footer>
	{/if}
</Card.Root>
