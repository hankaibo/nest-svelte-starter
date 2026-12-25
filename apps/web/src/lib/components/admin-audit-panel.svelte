<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { adminApi } from '#lib/api/admin.js';
	import { errorMessage } from '#lib/api/client.js';
	import type { AdminAuditEvent, AdminEventsOverview } from '#lib/api/types.js';
	import { describeActor, isUuid, previewJson, shortId } from '#lib/admin-insights.js';
	import { formatCount } from '#lib/entitlements.js';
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

	let audits = $state<AdminAuditEvent[]>([]);
	let auditTotal = $state(0);
	let auditPage = $state(1);
	let auditHasNext = $state(false);
	let auditLoading = $state(true);
	let auditRefreshing = $state(false);
	let auditError = $state('');
	let actionInput = $state('');
	let activeAction = $state('');
	let actorFilter = $state<'' | 'user' | 'platform_admin' | 'system'>('');
	let tenantInput = $state('');
	let activeTenantId = $state('');

	let events = $state<AdminEventsOverview | null>(null);
	let eventsLoading = $state(true);
	let eventsBusy = $state(false);
	let eventsError = $state('');

	const hasAuditFilter = $derived(Boolean(activeAction || actorFilter || activeTenantId));

	async function loadAudits(options: { silent?: boolean } = {}) {
		if (options.silent) auditRefreshing = true;
		else auditLoading = true;
		auditError = '';
		try {
			const data = await adminApi.listAdminAuditLogs({
				page: auditPage,
				limit: PAGE_SIZE,
				tenantId: activeTenantId || undefined,
				action: activeAction || undefined,
				actorType: actorFilter || undefined
			});
			audits = data.data;
			auditTotal = data.total;
			auditHasNext = data.hasNextPage;
		} catch (error) {
			if (!options.silent) audits = [];
			auditError = errorMessage(error);
		} finally {
			auditLoading = false;
			auditRefreshing = false;
		}
	}

	function applyAuditFilters() {
		const tenantId = tenantInput.trim();
		if (tenantId && !isUuid(tenantId)) {
			toast.error('租户 ID 需为完整 UUID');
			return;
		}
		auditPage = 1;
		activeAction = actionInput.trim();
		activeTenantId = tenantId;
		void loadAudits();
	}

	function resetAuditFilters() {
		actionInput = '';
		activeAction = '';
		actorFilter = '';
		tenantInput = '';
		activeTenantId = '';
		auditPage = 1;
		void loadAudits();
	}

	async function loadEvents(showSpinner = true) {
		if (showSpinner) eventsLoading = true;
		else eventsBusy = true;
		eventsError = '';
		try {
			events = await adminApi.getAdminEvents(20);
		} catch (error) {
			eventsError = errorMessage(error);
		} finally {
			eventsLoading = false;
			eventsBusy = false;
		}
	}

	onMount(() => {
		void loadAudits();
		void loadEvents();
	});
</script>

<div class="flex flex-col gap-6">
	<Card.Root>
		<Card.Header>
			<AdminPanelHeader
				title="审计日志"
				description="跨租户查看租户与平台管理员的关键操作；审计记录只追加、与业务写入同事务。"
			>
				{#snippet badge()}
					{#if !auditLoading && !auditError}
						<Badge variant="secondary">{auditTotal} 条记录</Badge>
					{/if}
				{/snippet}
				<AdminSearchForm
					bind:value={actionInput}
					placeholder="按动作筛选（如 member. / tenant.plan）…"
					ariaLabel="搜索审计动作"
					hasActiveFilter={hasAuditFilter}
					onSubmit={applyAuditFilters}
					onClear={resetAuditFilters}
				>
					<Input
						bind:value={tenantInput}
						class="h-8 w-44 font-mono text-xs"
						placeholder="租户 ID（UUID）"
						aria-label="按租户 ID 筛选"
					/>
					<select
						class="h-8 rounded-md border bg-background px-2 text-xs"
						aria-label="操作者类型"
						bind:value={actorFilter}
						onchange={() => {
							auditPage = 1;
							void loadAudits();
						}}
					>
						<option value="">全部操作者</option>
						<option value="user">租户用户</option>
						<option value="platform_admin">平台管理员</option>
						<option value="system">系统自动</option>
					</select>
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={auditLoading || auditRefreshing}
						onclick={() => void loadAudits({ silent: true })}
					>
						{#if auditRefreshing}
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
			{#if auditLoading}
				{#each Array.from({ length: 4 }, (_, i) => i) as i (i)}
					<Skeleton class="h-12 w-full" />
				{/each}
			{:else if auditError && audits.length === 0}
				<AdminErrorState message={auditError} onRetry={() => loadAudits()} />
			{:else if audits.length === 0}
				<AdminEmptyState message={hasAuditFilter ? '没有匹配的审计记录。' : '暂无审计记录。'} />
			{:else}
				{#if auditError}
					<p
						class="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
					>
						刷新失败：{auditError}（展示的是上次结果）
					</p>
				{/if}
				<div class="overflow-x-auto">
					<table class="w-full min-w-[760px] text-sm">
						<thead>
							<tr class="border-b text-left text-xs text-muted-foreground">
								<th class="px-2 py-2 font-medium">时间</th>
								<th class="px-2 py-2 font-medium">租户</th>
								<th class="px-2 py-2 font-medium">操作者</th>
								<th class="px-2 py-2 font-medium">动作</th>
								<th class="px-2 py-2 font-medium">数据</th>
							</tr>
						</thead>
						<tbody>
							{#each audits as entry (entry.id)}
								<tr class="border-b transition-colors last:border-0 hover:bg-muted/30">
									<td class="px-2 py-3 whitespace-nowrap text-muted-foreground">
										{formatDate(entry.createdAt)}
									</td>
									<td class="px-2 py-3">
										<div class="font-medium">{entry.tenantName}</div>
										<div class="font-mono text-xs text-muted-foreground">
											{shortId(entry.tenantId)}
										</div>
									</td>
									<td class="px-2 py-3 whitespace-nowrap">
										{describeActor(entry.actorType, entry.actorId)}
									</td>
									<td class="px-2 py-3">
										<Badge variant="outline">{entry.action}</Badge>
									</td>
									<td
										class="max-w-72 truncate px-2 py-3 font-mono text-xs text-muted-foreground"
										title={previewJson(entry.data, 500)}
									>
										{previewJson(entry.data)}
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
				<AdminPagination
					page={auditPage}
					total={auditTotal}
					hasNextPage={auditHasNext}
					disabled={auditLoading || auditRefreshing}
					onPrev={() => {
						auditPage -= 1;
						void loadAudits();
					}}
					onNext={() => {
						auditPage += 1;
						void loadAudits();
					}}
				/>
			{/if}
		</Card.Content>
	</Card.Root>

	<Card.Root>
		<Card.Header>
			<AdminPanelHeader
				title="Outbox 事件"
				description="异步事件队列概况：待投递消息、重试中消息、死信与已处理 inbox（由 @nestjs/outbox 维护）。"
			>
				{#snippet badge()}
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={eventsBusy || eventsLoading}
						onclick={() => void loadEvents(false)}
					>
						{#if eventsBusy}
							<Spinner class="size-3.5" />
						{:else}
							<RefreshCwIcon class="size-3.5" />
						{/if}
						刷新
					</Button>
				{/snippet}
			</AdminPanelHeader>
		</Card.Header>

		<Card.Content class="flex flex-col gap-5">
			{#if eventsLoading}
				<div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
					{#each Array.from({ length: 4 }, (_, i) => i) as i (i)}
						<Skeleton class="h-16 w-full" />
					{/each}
				</div>
			{:else if eventsError && !events}
				<AdminErrorState message={eventsError} onRetry={() => loadEvents()} />
			{:else if events}
				{#if eventsError}
					<p
						class="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
					>
						刷新失败：{eventsError}（展示的是上次结果）
					</p>
				{/if}
				<div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
					<div class="rounded-lg border px-3 py-2">
						<p class="text-xs text-muted-foreground">待投递消息</p>
						<p class="mt-1 text-lg font-semibold tabular-nums">
							{formatCount(events.summary.pendingMessages)}
						</p>
					</div>
					<div class="rounded-lg border px-3 py-2">
						<p class="text-xs text-muted-foreground">重试中（attempts &gt; 0）</p>
						<p class="mt-1 text-lg font-semibold tabular-nums">
							{formatCount(events.summary.retryingMessages)}
						</p>
					</div>
					<div class="rounded-lg border px-3 py-2">
						<p class="text-xs text-muted-foreground">死信</p>
						<p
							class="mt-1 text-lg font-semibold tabular-nums {events.summary.deadLetters > 0
								? 'text-destructive'
								: ''}"
						>
							{formatCount(events.summary.deadLetters)}
						</p>
					</div>
					<div class="rounded-lg border px-3 py-2">
						<p class="text-xs text-muted-foreground">已处理 inbox</p>
						<p class="mt-1 text-lg font-semibold tabular-nums">
							{formatCount(events.summary.inboxProcessed)}
						</p>
					</div>
				</div>

				<section class="flex flex-col gap-2">
					<h3 class="text-sm font-medium">最近待投递消息（最多 20 条）</h3>
					{#if events.pending.length === 0}
						<AdminEmptyState message="当前没有待投递消息。" />
					{:else}
						<div class="overflow-x-auto">
							<table class="w-full min-w-[640px] text-xs">
								<thead>
									<tr class="border-b text-left text-muted-foreground">
										<th class="px-2 py-2 font-medium">Topic</th>
										<th class="px-2 py-2 font-medium">Key</th>
										<th class="px-2 py-2 font-medium">尝试次数</th>
										<th class="px-2 py-2 font-medium">最近错误</th>
										<th class="px-2 py-2 font-medium">创建时间</th>
									</tr>
								</thead>
								<tbody>
									{#each events.pending as message (message.id)}
										<tr class="border-b last:border-0">
											<td class="px-2 py-2">
												<Badge variant="outline">{message.topic}</Badge>
											</td>
											<td class="px-2 py-2 font-mono text-muted-foreground">
												{shortId(message.key)}
											</td>
											<td class="px-2 py-2 tabular-nums">{message.attempts}</td>
											<td class="max-w-56 truncate px-2 py-2 text-muted-foreground">
												{message.lastError || '—'}
											</td>
											<td class="px-2 py-2 whitespace-nowrap text-muted-foreground">
												{formatDate(message.createdAt)}
											</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
					{/if}
				</section>

				<section class="flex flex-col gap-2">
					<h3 class="text-sm font-medium">最近死信（最多 20 条）</h3>
					{#if events.deadLetters.length === 0}
						<AdminEmptyState message="没有死信，事件消费正常。" />
					{:else}
						<div class="overflow-x-auto">
							<table class="w-full min-w-[640px] text-xs">
								<thead>
									<tr class="border-b text-left text-muted-foreground">
										<th class="px-2 py-2 font-medium">Topic</th>
										<th class="px-2 py-2 font-medium">失败原因</th>
										<th class="px-2 py-2 font-medium">尝试次数</th>
										<th class="px-2 py-2 font-medium">最近错误</th>
										<th class="px-2 py-2 font-medium">失败时间</th>
									</tr>
								</thead>
								<tbody>
									{#each events.deadLetters as letter (letter.id)}
										<tr class="border-b last:border-0">
											<td class="px-2 py-2">
												<Badge variant="destructive">{letter.topic}</Badge>
											</td>
											<td class="px-2 py-2">{letter.reason}</td>
											<td class="px-2 py-2 tabular-nums">{letter.attempts}</td>
											<td class="max-w-56 truncate px-2 py-2 text-muted-foreground">
												{letter.lastError || '—'}
											</td>
											<td class="px-2 py-2 whitespace-nowrap text-muted-foreground">
												{formatDate(letter.failedAt)}
											</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
					{/if}
				</section>
			{/if}
		</Card.Content>
	</Card.Root>
</div>
