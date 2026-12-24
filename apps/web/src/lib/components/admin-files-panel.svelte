<script lang="ts">
	import { onMount } from 'svelte';
	import { adminApi } from '#lib/api/admin.js';
	import { errorMessage } from '#lib/api/client.js';
	import type { AdminFileRecord, AdminFileSummary } from '#lib/api/types.js';
	import { shortId } from '#lib/admin-insights.js';
	import { formatBytes, formatCount } from '#lib/entitlements.js';
	import { formatDate } from '#lib/redirect.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Card from '#lib/components/ui/card/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import { Spinner } from '#lib/components/ui/spinner/index.js';
	import SearchIcon from '@lucide/svelte/icons/search';
	import XIcon from '@lucide/svelte/icons/x';

	const PAGE_SIZE = 20;

	let files = $state<AdminFileRecord[]>([]);
	let summary = $state<AdminFileSummary | null>(null);
	let total = $state(0);
	let pageNumber = $state(1);
	let hasNextPage = $state(false);
	let loading = $state(true);
	let loadError = $state('');

	let searchInput = $state('');
	let activeSearch = $state('');
	let statusFilter = $state<'' | 'active' | 'deleted'>('');
	let visibilityFilter = $state<'' | 'private' | 'public'>('');

	async function loadFiles() {
		loading = true;
		loadError = '';
		try {
			const data = await adminApi.listAdminFiles({
				page: pageNumber,
				limit: PAGE_SIZE,
				search: activeSearch || undefined,
				status: statusFilter || undefined,
				visibility: visibilityFilter || undefined
			});
			files = data.data;
			total = data.total;
			hasNextPage = data.hasNextPage;
			summary = data.summary;
		} catch (error) {
			files = [];
			loadError = errorMessage(error);
		} finally {
			loading = false;
		}
	}

	function applyFilters(event: SubmitEvent) {
		event.preventDefault();
		pageNumber = 1;
		activeSearch = searchInput.trim();
		void loadFiles();
	}

	function resetFilters() {
		searchInput = '';
		activeSearch = '';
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
	<Card.Header class="gap-4">
		<div class="flex flex-wrap items-start justify-between gap-3">
			<div>
				<Card.Title class="text-xl">文件存储概览</Card.Title>
				<Card.Description>跨租户查看文件元数据与容量占用（不展示私有文件内容）。</Card.Description>
			</div>
			{#if summary && !loading && !loadError}
				<Badge variant="secondary">{formatCount(summary.activeCount)} 个活跃文件</Badge>
			{/if}
		</div>

		{#if summary}
			<div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
				<div class="rounded-lg border px-3 py-2">
					<p class="text-xs text-muted-foreground">活跃文件</p>
					<p class="mt-1 text-lg font-semibold">{formatCount(summary.activeCount)}</p>
				</div>
				<div class="rounded-lg border px-3 py-2">
					<p class="text-xs text-muted-foreground">活跃存储占用</p>
					<p class="mt-1 text-lg font-semibold">{formatBytes(summary.activeBytes)}</p>
				</div>
				<div class="rounded-lg border px-3 py-2">
					<p class="text-xs text-muted-foreground">已删除（软删）</p>
					<p class="mt-1 text-lg font-semibold">{formatCount(summary.deletedCount)}</p>
				</div>
				<div class="rounded-lg border px-3 py-2">
					<p class="text-xs text-muted-foreground">涉及租户</p>
					<p class="mt-1 text-lg font-semibold">{formatCount(summary.tenantsWithActiveFiles)}</p>
				</div>
			</div>
		{/if}

		<form class="flex flex-wrap gap-2" onsubmit={applyFilters}>
			<div class="relative min-w-48 flex-1">
				<SearchIcon
					class="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
				/>
				<Input
					bind:value={searchInput}
					placeholder="按租户名、slug、用途或上传者搜索…"
					class="pl-8"
					aria-label="搜索文件"
				/>
			</div>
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
			<Button type="submit" variant="outline">搜索</Button>
			{#if activeSearch || statusFilter || visibilityFilter}
				<Button type="button" variant="ghost" size="sm" onclick={resetFilters}>
					<XIcon class="size-3.5" /> 重置
				</Button>
			{/if}
		</form>
	</Card.Header>

	<Card.Content class="flex flex-col gap-3">
		{#if loading}
			{#each Array.from({ length: 4 }, (_, i) => i) as i (i)}
				<Skeleton class="h-14 w-full" />
			{/each}
		{:else if loadError}
			<div class="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-6 text-sm">
				<p class="font-medium text-destructive">加载失败</p>
				<p class="mt-1 text-muted-foreground">{loadError}</p>
				<Button variant="outline" size="sm" class="mt-3" onclick={loadFiles}>重试</Button>
			</div>
		{:else if files.length === 0}
			<div
				class="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground"
			>
				{activeSearch || statusFilter || visibilityFilter
					? '没有匹配的文件。'
					: '暂无租户上传文件。'}
			</div>
		{:else}
			<div class="overflow-x-auto">
				<table class="w-full min-w-[820px] text-sm">
					<thead>
						<tr class="border-b text-left text-muted-foreground">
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
							<tr class="border-b last:border-0">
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
								<td class="px-2 py-3 whitespace-nowrap">{formatBytes(file.sizeBytes)}</td>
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

	{#if !loading && !loadError && (pageNumber > 1 || hasNextPage)}
		<Card.Footer class="justify-between border-t">
			<p class="text-sm text-muted-foreground">第 {pageNumber} 页 · 共 {total} 条</p>
			<div class="flex gap-2">
				<Button
					variant="outline"
					size="sm"
					disabled={pageNumber <= 1}
					onclick={() => {
						pageNumber -= 1;
						void loadFiles();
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
						void loadFiles();
					}}
				>
					下一页
				</Button>
			</div>
		</Card.Footer>
	{/if}
</Card.Root>
