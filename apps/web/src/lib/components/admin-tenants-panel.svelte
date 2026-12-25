<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { adminApi } from '#lib/api/admin.js';
	import { errorMessage } from '#lib/api/client.js';
	import type {
		AdminTenantDetail,
		AppleSubscriptionView,
		Plan,
		PlanLimitKey,
		Tenant,
		TenantEntitlements,
		TenantStatus,
		TenantUsage
	} from '#lib/api/types.js';
	import {
		appleEnvironmentLabel,
		subscriptionStatusLabel,
		subscriptionStatusVariant
	} from '#lib/billing.js';
	import {
		LIMIT_FIELDS,
		buildOverrideInputs,
		draftsFromOverrides,
		emptyOverrideDrafts,
		formatBytes,
		formatCount,
		formatLimit,
		type OverrideDrafts
	} from '#lib/entitlements.js';
	import { shortId } from '#lib/admin-insights.js';
	import { formatDate } from '#lib/redirect.js';
	import AdminEmptyState from '#lib/components/admin-empty-state.svelte';
	import AdminErrorState from '#lib/components/admin-error-state.svelte';
	import AdminPagination from '#lib/components/admin-pagination.svelte';
	import AdminPanelHeader from '#lib/components/admin-panel-header.svelte';
	import AdminSearchForm from '#lib/components/admin-search-form.svelte';
	import AdminUsageBar from '#lib/components/admin-usage-bar.svelte';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Card from '#lib/components/ui/card/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import { Spinner } from '#lib/components/ui/spinner/index.js';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import CircleXIcon from '@lucide/svelte/icons/circle-x';
	import RefreshCwIcon from '@lucide/svelte/icons/refresh-cw';
	import XIcon from '@lucide/svelte/icons/x';

	const PAGE_SIZE = 20;

	let tenants = $state<Tenant[]>([]);
	let total = $state(0);
	let pageNumber = $state(1);
	let hasNextPage = $state(false);
	let loading = $state(true);
	let loadError = $state('');

	let searchInput = $state('');
	let activeSearch = $state('');
	let refreshing = $state(false);
	let busyId = $state<string | null>(null);
	let detail = $state<AdminTenantDetail | null>(null);
	let detailId = $state<string | null>(null);
	let detailLoading = $state(false);
	let detailError = $state('');

	let plans = $state<Plan[]>([]);
	let entitlements = $state<TenantEntitlements | null>(null);
	let usage = $state<TenantUsage | null>(null);
	let billing = $state<AppleSubscriptionView | null>(null);
	let selectedPlan = $state('');
	let overrideDrafts = $state<OverrideDrafts>(emptyOverrideDrafts());
	let savingPlan = $state(false);
	let savingOverrides = $state(false);

	const roleLabel: Record<string, string> = { owner: '所有者', admin: '管理员', member: '成员' };

	async function loadTenants(options: { silent?: boolean } = {}) {
		if (options.silent) refreshing = true;
		else loading = true;
		loadError = '';
		try {
			const data = await adminApi.listTenants({
				page: pageNumber,
				limit: PAGE_SIZE,
				search: activeSearch || undefined
			});
			tenants = data.data;
			total = data.total;
			hasNextPage = data.hasNextPage;
		} catch (error) {
			if (!options.silent) tenants = [];
			loadError = errorMessage(error);
		} finally {
			loading = false;
			refreshing = false;
		}
	}

	function applySearch() {
		pageNumber = 1;
		activeSearch = searchInput.trim();
		void loadTenants();
	}

	function clearSearch() {
		searchInput = '';
		activeSearch = '';
		pageNumber = 1;
		void loadTenants();
	}

	async function toggleStatus(tenant: Tenant) {
		const status: TenantStatus = tenant.status === 'active' ? 'disabled' : 'active';
		const label = status === 'disabled' ? '禁用' : '启用';
		if (
			!confirm(
				`确认${label}租户「${tenant.name}」？${status === 'disabled' ? '其成员刷新令牌将失效。' : ''}`
			)
		) {
			return;
		}
		busyId = tenant.id;
		try {
			await adminApi.setTenantStatus(tenant.id, { status });
			toast.success(`已${label}`);
			await loadTenants({ silent: true });
			if (detailId === tenant.id) await refreshEntitlements(tenant.id);
		} catch (error) {
			toast.error(errorMessage(error));
		} finally {
			busyId = null;
		}
	}

	async function loadDetail(id: string) {
		const [detailData, planList, entitlementData, usageData, billingData] = await Promise.all([
			adminApi.getTenant(id),
			adminApi.listPlans(),
			adminApi.getTenantEntitlements(id),
			adminApi.getTenantUsage(id),
			adminApi.getTenantSubscription(id)
		]);
		detail = detailData;
		plans = planList;
		entitlements = entitlementData;
		usage = usageData;
		billing = billingData;
		selectedPlan = entitlementData.plan;
		overrideDrafts = draftsFromOverrides(entitlementData.overrides);
	}

	async function retryDetail() {
		if (!detailId) return;
		detailLoading = true;
		detailError = '';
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
		entitlements = null;
		usage = null;
		billing = null;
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
		entitlements = null;
		usage = null;
		billing = null;
		detailError = '';
		detailId = null;
	}

	async function refreshEntitlements(id: string) {
		const [detailData, entitlementData, usageData, billingData] = await Promise.all([
			adminApi.getTenant(id),
			adminApi.getTenantEntitlements(id),
			adminApi.getTenantUsage(id),
			adminApi.getTenantSubscription(id)
		]);
		detail = detailData;
		entitlements = entitlementData;
		usage = usageData;
		billing = billingData;
		selectedPlan = entitlementData.plan;
		overrideDrafts = draftsFromOverrides(entitlementData.overrides);
	}

	async function savePlan(tenantId: string) {
		if (!entitlements || selectedPlan === entitlements.plan) return;
		savingPlan = true;
		try {
			await adminApi.setTenantPlan(tenantId, { plan: selectedPlan });
			toast.success('套餐已更新');
			await Promise.all([refreshEntitlements(tenantId), loadTenants({ silent: true })]);
		} catch (error) {
			toast.error(errorMessage(error));
		} finally {
			savingPlan = false;
		}
	}

	async function saveOverrides(tenantId: string) {
		if (!entitlements) return;
		const built = buildOverrideInputs(overrideDrafts);
		if (!built.ok) {
			toast.error(built.message);
			return;
		}
		savingOverrides = true;
		try {
			const [updated, usageData] = await Promise.all([
				adminApi.replaceTenantQuotaOverrides(tenantId, { overrides: built.overrides }),
				adminApi.getTenantUsage(tenantId)
			]);
			entitlements = updated;
			usage = usageData;
			overrideDrafts = draftsFromOverrides(updated.overrides);
			toast.success('配额覆写已保存');
		} catch (error) {
			toast.error(errorMessage(error));
		} finally {
			savingOverrides = false;
		}
	}

	function planDefault(key: PlanLimitKey): number | null {
		const current = plans.find((plan) => plan.code === entitlements?.plan);
		return current ? current.limits[key] : null;
	}

	onMount(() => {
		void loadTenants();
	});
</script>

<div class="flex flex-col gap-6">
	<Card.Root>
		<Card.Header>
			<AdminPanelHeader
				title="租户管理"
				description="查看租户成员与用量，调整套餐、配额与启用状态。"
			>
				{#snippet badge()}
					{#if !loading && !loadError}
						<Badge variant="secondary">{total} 个租户</Badge>
					{/if}
				{/snippet}
				<AdminSearchForm
					bind:value={searchInput}
					placeholder="按名称或 slug 搜索…"
					ariaLabel="搜索租户"
					hasActiveFilter={Boolean(activeSearch)}
					onSubmit={applySearch}
					onClear={clearSearch}
				>
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={loading || refreshing}
						onclick={() => void loadTenants({ silent: true })}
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
			{:else if loadError && tenants.length === 0}
				<AdminErrorState message={loadError} onRetry={() => loadTenants()} />
			{:else if tenants.length === 0}
				<AdminEmptyState
					message={activeSearch ? '没有匹配的租户。' : '暂无租户。'}
					hint={activeSearch ? undefined : 'iOS 用户登录后通过 POST /tenants 创建租户。'}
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
					<table class="w-full min-w-[680px] text-sm">
						<thead>
							<tr class="border-b text-left text-xs text-muted-foreground">
								<th class="px-2 py-2 font-medium">租户</th>
								<th class="px-2 py-2 font-medium">套餐</th>
								<th class="px-2 py-2 font-medium">状态</th>
								<th class="px-2 py-2 font-medium">创建时间</th>
								<th class="px-2 py-2 text-right font-medium">操作</th>
							</tr>
						</thead>
						<tbody>
							{#each tenants as tenant (tenant.id)}
								<tr
									class="border-b transition-colors last:border-0 {detailId === tenant.id
										? 'bg-muted/50'
										: 'hover:bg-muted/30'}"
								>
									<td class="px-2 py-3">
										<div class="font-medium">{tenant.name}</div>
										<div class="font-mono text-xs text-muted-foreground">{tenant.slug}</div>
									</td>
									<td class="px-2 py-3"><Badge variant="outline">{tenant.plan}</Badge></td>
									<td class="px-2 py-3">
										<Badge variant={tenant.status === 'active' ? 'default' : 'destructive'}>
											{tenant.status === 'active' ? '正常' : '已禁用'}
										</Badge>
									</td>
									<td class="px-2 py-3 text-muted-foreground">{formatDate(tenant.createdAt)}</td>
									<td class="px-2 py-3">
										<div class="flex justify-end gap-2">
											<Button
												variant={detailId === tenant.id ? 'secondary' : 'ghost'}
												size="sm"
												aria-expanded={detailId === tenant.id}
												disabled={detailLoading && detailId === tenant.id}
												onclick={() => showDetail(tenant.id)}
											>
												{detailId === tenant.id ? '收起详情' : '详情'}
											</Button>
											<Button
												variant={tenant.status === 'active' ? 'outline' : 'secondary'}
												size="sm"
												disabled={busyId === tenant.id}
												onclick={() => toggleStatus(tenant)}
											>
												{#if busyId === tenant.id}
													<Spinner class="size-3.5" />
												{:else if tenant.status === 'active'}
													<CircleXIcon class="size-3.5" /> 禁用
												{:else}
													<CircleCheckIcon class="size-3.5" /> 启用
												{/if}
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
						void loadTenants();
					}}
					onNext={() => {
						pageNumber += 1;
						void loadTenants();
					}}
				/>
			{/if}
		</Card.Content>
	</Card.Root>

	{#if detailId}
		<Card.Root id="tenant-detail" class="scroll-mt-20">
			<Card.Header>
				<div class="flex flex-wrap items-start justify-between gap-3">
					<div class="min-w-0">
						<Card.Title class="text-lg">
							{detail ? detail.name : '租户详情'}
						</Card.Title>
						<Card.Description class="mt-1 flex flex-wrap items-center gap-2">
							{#if detail}
								<span class="font-mono text-xs">{detail.slug}</span>
								<Badge variant="secondary">
									{detail.kind === 'personal' ? '个人租户' : '团队租户'}
								</Badge>
								<Badge variant="outline">{detail.plan}</Badge>
								<Badge variant="secondary">
									{detail.planSource === 'apple_iap'
										? '苹果订阅'
										: detail.planSource === 'manual'
											? '手动套餐'
											: '默认套餐'}
								</Badge>
								<Badge variant={detail.status === 'active' ? 'default' : 'destructive'}>
									{detail.status === 'active' ? '正常' : '已禁用'}
								</Badge>
								<span class="text-xs">创建于 {formatDate(detail.createdAt)}</span>
							{:else}
								正在读取租户信息…
							{/if}
						</Card.Description>
					</div>
					<div class="flex gap-2">
						<Button
							variant="outline"
							size="sm"
							disabled={detailLoading || !detailId}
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
					<div class="grid gap-4 md:grid-cols-2">
						<Skeleton class="h-40 w-full" />
						<Skeleton class="h-40 w-full" />
					</div>
					<Skeleton class="h-24 w-full" />
				{:else if detailError}
					<AdminErrorState message={detailError} onRetry={() => void retryDetail()} />
				{:else if detail}
					<section class="flex flex-col gap-2">
						<h3 class="text-sm font-medium">
							成员 <span class="text-muted-foreground">（{detail.members.length}）</span>
						</h3>
						{#if detail.members.length === 0}
							<AdminEmptyState message="该租户暂无成员。" />
						{:else}
							<ul class="divide-y rounded-lg border">
								{#each detail.members as member (member.id)}
									<li class="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
										<span class="font-medium">{member.displayName || '未设置昵称'}</span>
										<Badge variant="secondary">{roleLabel[member.role] ?? member.role}</Badge>
										<Badge variant={member.status === 'active' ? 'outline' : 'destructive'}>
											{member.status === 'active' ? '正常' : '已停用'}
										</Badge>
										<span class="ml-auto font-mono text-xs text-muted-foreground">
											{shortId(member.userId)}
										</span>
									</li>
								{/each}
							</ul>
						{/if}
					</section>

					<section class="flex flex-col gap-2">
						<div class="flex flex-wrap items-center gap-2">
							<h3 class="text-sm font-medium">Apple 订阅</h3>
							{#if billing}
								<Badge variant="outline">{billing.plan}</Badge>
								<span class="text-xs text-muted-foreground">
									套餐来源：{billing.planSource === 'apple_iap'
										? 'Apple 订阅'
										: billing.planSource === 'manual'
											? '手动套餐'
											: '默认套餐'}
								</span>
							{/if}
						</div>
						{#if !billing}
							<Skeleton class="h-24 w-full" />
						{:else if billing.subscriptions.length === 0}
							<AdminEmptyState
								message="该租户暂无 Apple 订阅记录。"
								hint="手动套餐或默认套餐的租户不会生成订阅链。"
							/>
						{:else}
							<div class="flex flex-col gap-2">
								{#each billing.subscriptions as subscription (subscription.id)}
									<article class="rounded-lg border p-3 text-sm">
										<div class="flex flex-wrap items-center gap-2">
											<Badge variant={subscriptionStatusVariant(subscription.status)}>
												{subscriptionStatusLabel(subscription.status)}
											</Badge>
											<span class="font-medium">{subscription.plan}</span>
											<span class="font-mono text-xs text-muted-foreground">
												{subscription.productId}
											</span>
											<Badge variant="outline">
												{appleEnvironmentLabel(subscription.environment)}
											</Badge>
											<Badge variant="outline">
												自动续费{subscription.autoRenewStatus ? '开启' : '关闭'}
											</Badge>
										</div>
										<dl class="mt-3 grid gap-x-4 gap-y-2 text-xs sm:grid-cols-2">
											<div>
												<dt class="text-muted-foreground">原始交易号</dt>
												<dd class="font-mono break-all">{subscription.originalTransactionId}</dd>
											</div>
											<div>
												<dt class="text-muted-foreground">最近交易号</dt>
												<dd class="font-mono break-all">{subscription.lastTransactionId}</dd>
											</div>
											<div>
												<dt class="text-muted-foreground">当前到期时间</dt>
												<dd>
													{subscription.expiresAt ? formatDate(subscription.expiresAt) : '—'}
												</dd>
											</div>
											<div>
												<dt class="text-muted-foreground">宽限截止时间</dt>
												<dd>
													{subscription.gracePeriodExpiresAt
														? formatDate(subscription.gracePeriodExpiresAt)
														: '—'}
												</dd>
											</div>
											<div>
												<dt class="text-muted-foreground">最近校验时间</dt>
												<dd>{formatDate(subscription.lastVerifiedAt)}</dd>
											</div>
											<div>
												<dt class="text-muted-foreground">App Account Token</dt>
												<dd class="font-mono break-all">
													{subscription.appAccountToken ?? '—'}
												</dd>
											</div>
										</dl>
									</article>
								{/each}
							</div>
						{/if}
					</section>

					{#if entitlements}
						<div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
							<section class="flex flex-col gap-3">
								<div class="flex flex-wrap items-center gap-2">
									<h3 class="text-sm font-medium">用量</h3>
									<Badge variant="outline">{entitlements.plan}</Badge>
								</div>
								{#if usage}
									<div class="flex flex-col gap-3 rounded-lg border p-4">
										<AdminUsageBar
											label="存储空间"
											used={usage.storage.usedBytes}
											limit={usage.storage.limitBytes}
											usedText={formatBytes(usage.storage.usedBytes)}
											limitText={formatBytes(usage.storage.limitBytes)}
										/>
										<AdminUsageBar
											label="本月 AI Tokens（{usage.ai.month}）"
											used={usage.ai.tokens}
											limit={usage.ai.limitTokens}
											usedText={formatCount(usage.ai.tokens)}
											limitText={formatCount(usage.ai.limitTokens)}
										/>
										<AdminUsageBar
											label="本月 AI 调用次数"
											used={usage.ai.calls}
											limit={usage.ai.limitCalls}
											usedText={formatCount(usage.ai.calls)}
											limitText={formatCount(usage.ai.limitCalls)}
										/>
									</div>
								{:else}
									<Skeleton class="h-32 w-full" />
								{/if}

								<form
									class="flex flex-wrap items-center gap-2"
									onsubmit={(event) => {
										event.preventDefault();
										void savePlan(detailId ?? '');
									}}
								>
									<label class="text-sm text-muted-foreground" for="tenant-plan"> 套餐 </label>
									<select
										id="tenant-plan"
										class="h-8 rounded-md border bg-background px-2 text-sm"
										bind:value={selectedPlan}
									>
										{#each plans as plan (plan.code)}
											<option value={plan.code}>{plan.name}（{plan.code}）</option>
										{/each}
									</select>
									<Button
										type="submit"
										variant="outline"
										size="sm"
										disabled={savingPlan || selectedPlan === entitlements.plan}
									>
										{#if savingPlan}<Spinner class="size-3.5" />{/if}
										保存套餐
									</Button>
								</form>
								<p class="text-xs text-muted-foreground">
									手动改套餐会标记为「手动套餐」，Apple 订阅过期/退款只回退由 Apple
									开通的套餐，不会覆盖手动设置。
								</p>
							</section>

							<section class="flex flex-col gap-3">
								<div>
									<h3 class="text-sm font-medium">配额覆写</h3>
									<p class="mt-0.5 text-xs text-muted-foreground">留空则跟随套餐默认限额。</p>
								</div>
								<form
									class="flex flex-col gap-3 rounded-lg border p-4"
									onsubmit={(event) => {
										event.preventDefault();
										void saveOverrides(detailId ?? '');
									}}
								>
									<div
										class="hidden grid-cols-[minmax(0,9rem)_minmax(0,1fr)_minmax(0,1fr)] gap-2 text-xs text-muted-foreground sm:grid"
									>
										<span>限额项</span>
										<span>覆写值</span>
										<span>备注 / 过期时间（可选）</span>
									</div>
									{#each LIMIT_FIELDS as field (field.key)}
										<div
											class="grid gap-2 sm:grid-cols-[minmax(0,9rem)_minmax(0,1fr)_minmax(0,1fr)] sm:items-start"
										>
											<div class="pt-1 text-sm sm:text-xs">
												<span class="font-medium sm:font-normal">{field.label}</span>
												<span class="mt-0.5 block text-xs text-muted-foreground">
													默认 {formatLimit(field, planDefault(field.key))}
												</span>
											</div>
											<Input
												type="text"
												inputmode="numeric"
												class="h-8"
												placeholder="覆盖值"
												aria-label={`${field.label}覆写值`}
												bind:value={overrideDrafts[field.key].value}
											/>
											<div class="flex flex-col gap-2">
												<Input
													type="text"
													class="h-8"
													placeholder="备注"
													aria-label={`${field.label}备注`}
													bind:value={overrideDrafts[field.key].note}
												/>
												<div class="flex items-center gap-1.5">
													<Input
														type="datetime-local"
														class="h-8 min-w-0 flex-1"
														title="过期时间（本地时间，留空表示长期有效）"
														aria-label={`${field.label}过期时间`}
														bind:value={overrideDrafts[field.key].expiresAt}
													/>
													{#if overrideDrafts[field.key].expiresAt}
														<Button
															type="button"
															variant="ghost"
															size="sm"
															onclick={() => {
																overrideDrafts[field.key].expiresAt = '';
															}}
														>
															清除
														</Button>
													{/if}
												</div>
												<span class="text-xs text-muted-foreground">过期时间留空表示长期有效</span>
											</div>
										</div>
									{/each}
									<div>
										<Button type="submit" variant="outline" size="sm" disabled={savingOverrides}>
											{#if savingOverrides}<Spinner class="size-3.5" />{/if}
											保存配额覆写
										</Button>
									</div>
								</form>
							</section>
						</div>
					{/if}
				{/if}
			</Card.Content>
		</Card.Root>
	{/if}
</div>
