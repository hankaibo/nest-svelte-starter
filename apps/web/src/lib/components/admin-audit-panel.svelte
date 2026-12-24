<script lang="ts">
	import { onMount } from 'svelte';
	import { adminApi } from '#lib/api/admin.js';
	import { errorMessage } from '#lib/api/client.js';
	import type { AdminAuditEvent, AdminEventsOverview } from '#lib/api/types.js';
	import { describeActor, previewJson, shortId } from '#lib/admin-insights.js';
	import { formatCount } from '#lib/entitlements.js';
	import { formatDate } from '#lib/redirect.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Card from '#lib/components/ui/card/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import { Spinner } from '#lib/components/ui/spinner/index.js';
	import RefreshCwIcon from '@lucide/svelte/icons/refresh-cw';
	import SearchIcon from '@lucide/svelte/icons/search';
	import XIcon from '@lucide/svelte/icons/x';

	const PAGE_SIZE = 20;

	let audits = $state<AdminAuditEvent[]>([]);
	let auditTotal = $state(0);
	let auditPage = $state(1);
	let auditHasNext = $state(false);
	let auditLoading = $state(true);
	let auditError = $state('');
	let actionInput = $state('');
	let activeAction = $state('');
	let actorFilter = $state<'' | 'user' | 'platform_admin'>('');

	let events = $state<AdminEventsOverview | null>(null);
	let eventsLoading = $state(true);
	let eventsError = $state('');
	let eventsBusy = $state(false);

	async function loadAudits() {
		auditLoading = true;
		auditError = '';
		try {
			const data = await adminApi.listAdminAuditLogs({
				page: auditPage,
				limit: PAGE_SIZE,
				action: activeAction || undefined,
				actorType: actorFilter || undefined
			});
			audits = data.data;
			auditTotal = data.total;
			auditHasNext = data.hasNextPage;
		} catch (error) {
			audits = [];
			auditError = errorMessage(error);
		} finally {
			auditLoading = false;
		}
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

	function applyAuditFilters(event: SubmitEvent) {
		event.preventDefault();
		auditPage = 1;
		activeAction = actionInput.trim();
		void loadAudits();
	}

	function resetAuditFilters() {
		actionInput = '';
		activeAction = '';
		actorFilter = '';
		auditPage = 1;
		void loadAudits();
	}

	onMount(() => {
		void loadAudits();
		void loadEvents();
	});
</script>

<div class="flex flex-col gap-6">
	<Card.Root>
		<Card.Header class="gap-4">
			<div class="flex flex-wrap items-start justify-between gap-3">
				<div>
					<Card.Title class="text-xl">审计日志</Card.Title>
					<Card.Description>
						跨租户查看租户与平台管理员的关键操作；审计记录只追加、与业务写入同事务。
					</Card.Description>
				</div>
				{#if !auditLoading && !auditError}
					<Badge variant="secondary">{auditTotal} 条记录</Badge>
				{/if}
			</div>

			<form class="flex flex-wrap gap-2" onsubmit={applyAuditFilters}>
				<div class="relative min-w-48 flex-1">
					<SearchIcon
						class="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
					/>
					<Input
						bind:value={actionInput}
						placeholder="按动作筛选（如 member. / tenant.plan）…"
						class="pl-8"
						aria-label="搜索审计动作"
					/>
				</div>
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
				</select>
				<Button type="submit" variant="outline">搜索</Button>
				{#if activeAction || actorFilter}
					<Button type="button" variant="ghost" size="sm" onclick={resetAuditFilters}>
						<XIcon class="size-3.5" /> 重置
					</Button>
				{/if}
			</form>
		</Card.Header>

		<Card.Content class="flex flex-col gap-3">
			{#if auditLoading}
				{#each Array.from({ length: 4 }, (_, i) => i) as i (i)}
					<Skeleton class="h-12 w-full" />
				{/each}
			{:else if auditError}
				<div class="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-6 text-sm">
					<p class="font-medium text-destructive">加载失败</p>
					<p class="mt-1 text-muted-foreground">{auditError}</p>
					<Button variant="outline" size="sm" class="mt-3" onclick={loadAudits}>重试</Button>
				</div>
			{:else if audits.length === 0}
				<div
					class="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground"
				>
					{activeAction || actorFilter ? '没有匹配的审计记录。' : '暂无审计记录。'}
				</div>
			{:else}
				<div class="overflow-x-auto">
					<table class="w-full min-w-[760px] text-sm">
						<thead>
							<tr class="border-b text-left text-muted-foreground">
								<th class="px-2 py-2 font-medium">时间</th>
								<th class="px-2 py-2 font-medium">租户</th>
								<th class="px-2 py-2 font-medium">操作者</th>
								<th class="px-2 py-2 font-medium">动作</th>
								<th class="px-2 py-2 font-medium">数据</th>
							</tr>
						</thead>
						<tbody>
							{#each audits as entry (entry.id)}
								<tr class="border-b last:border-0">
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
									<td class="px-2 py-3 font-mono text-xs text-muted-foreground">
										{previewJson(entry.data)}
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		</Card.Content>

		{#if !auditLoading && !auditError && (auditPage > 1 || auditHasNext)}
			<Card.Footer class="justify-between border-t">
				<p class="text-sm text-muted-foreground">第 {auditPage} 页 · 共 {auditTotal} 条</p>
				<div class="flex gap-2">
					<Button
						variant="outline"
						size="sm"
						disabled={auditPage <= 1}
						onclick={() => {
							auditPage -= 1;
							void loadAudits();
						}}
					>
						上一页
					</Button>
					<Button
						variant="outline"
						size="sm"
						disabled={!auditHasNext}
						onclick={() => {
							auditPage += 1;
							void loadAudits();
						}}
					>
						下一页
					</Button>
				</div>
			</Card.Footer>
		{/if}
	</Card.Root>

	<Card.Root>
		<Card.Header>
			<div class="flex flex-wrap items-start justify-between gap-3">
				<div>
					<Card.Title class="text-xl">Outbox 事件</Card.Title>
					<Card.Description>
						异步事件队列概况：待投递消息、重试中消息、死信与已处理 inbox（由 @nestjs/outbox 维护）。
					</Card.Description>
				</div>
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
			</div>
		</Card.Header>

		<Card.Content class="flex flex-col gap-4">
			{#if eventsLoading}
				<div class="flex items-center gap-2 text-sm text-muted-foreground">
					<Spinner class="size-4" /> 正在读取事件队列…
				</div>
			{:else if eventsError}
				<div class="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-6 text-sm">
					<p class="font-medium text-destructive">加载失败</p>
					<p class="mt-1 text-muted-foreground">{eventsError}</p>
					<Button variant="outline" size="sm" class="mt-3" onclick={() => loadEvents()}>
						重试
					</Button>
				</div>
			{:else if events}
				<div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
					<div class="rounded-lg border px-3 py-2">
						<p class="text-xs text-muted-foreground">待投递消息</p>
						<p class="mt-1 text-lg font-semibold">{formatCount(events.summary.pendingMessages)}</p>
					</div>
					<div class="rounded-lg border px-3 py-2">
						<p class="text-xs text-muted-foreground">重试中（attempts &gt; 0）</p>
						<p class="mt-1 text-lg font-semibold">{formatCount(events.summary.retryingMessages)}</p>
					</div>
					<div class="rounded-lg border px-3 py-2">
						<p class="text-xs text-muted-foreground">死信</p>
						<p class="mt-1 text-lg font-semibold">{formatCount(events.summary.deadLetters)}</p>
					</div>
					<div class="rounded-lg border px-3 py-2">
						<p class="text-xs text-muted-foreground">已处理 inbox</p>
						<p class="mt-1 text-lg font-semibold">{formatCount(events.summary.inboxProcessed)}</p>
					</div>
				</div>

				<section class="flex flex-col gap-2">
					<h3 class="text-sm font-medium">最近待投递消息（最多 20 条）</h3>
					{#if events.pending.length === 0}
						<p
							class="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground"
						>
							当前没有待投递消息。
						</p>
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
											<td class="px-2 py-2">{message.attempts}</td>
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
						<p
							class="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground"
						>
							没有死信，事件消费正常。
						</p>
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
											<td class="px-2 py-2">{letter.attempts}</td>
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
