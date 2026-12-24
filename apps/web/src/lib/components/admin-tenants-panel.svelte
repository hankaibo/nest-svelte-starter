<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { adminApi } from '#lib/api/admin.js';
	import { errorMessage } from '#lib/api/client.js';
	import type {
		AdminTenantDetail,
		Plan,
		PlanLimitKey,
		Tenant,
		TenantEntitlements,
		TenantStatus,
		TenantUsage
	} from '#lib/api/types.js';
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
	import { formatDate } from '#lib/redirect.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Card from '#lib/components/ui/card/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import { Spinner } from '#lib/components/ui/spinner/index.js';
	import SearchIcon from '@lucide/svelte/icons/search';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import CircleXIcon from '@lucide/svelte/icons/circle-x';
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
	let busyId = $state<string | null>(null);
	let detail = $state<AdminTenantDetail | null>(null);
	let detailId = $state<string | null>(null);
	let detailLoading = $state(false);

	let plans = $state<Plan[]>([]);
	let entitlements = $state<TenantEntitlements | null>(null);
	let usage = $state<TenantUsage | null>(null);
	let selectedPlan = $state('');
	let overrideDrafts = $state<OverrideDrafts>(emptyOverrideDrafts());
	let savingPlan = $state(false);
	let savingOverrides = $state(false);

	async function loadTenants() {
		loading = true;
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
			tenants = [];
			loadError = errorMessage(error);
		} finally {
			loading = false;
		}
	}

	function applySearch(event: SubmitEvent) {
		event.preventDefault();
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
			await loadTenants();
			if (detailId === tenant.id) {
				detail = null;
				detailId = null;
			}
		} catch (error) {
			toast.error(errorMessage(error));
		} finally {
			busyId = null;
		}
	}

	async function loadDetail(id: string) {
		const [detailData, planList, entitlementData, usageData] = await Promise.all([
			adminApi.getTenant(id),
			adminApi.listPlans(),
			adminApi.getTenantEntitlements(id),
			adminApi.getTenantUsage(id)
		]);
		detail = detailData;
		plans = planList;
		entitlements = entitlementData;
		usage = usageData;
		selectedPlan = entitlementData.plan;
		overrideDrafts = draftsFromOverrides(entitlementData.overrides);
	}

	async function showDetail(id: string) {
		if (detailId === id) {
			detail = null;
			entitlements = null;
			usage = null;
			detailId = null;
			return;
		}
		detailId = id;
		detailLoading = true;
		detail = null;
		entitlements = null;
		usage = null;
		try {
			await loadDetail(id);
		} catch (error) {
			toast.error(errorMessage(error));
		} finally {
			detailLoading = false;
		}
	}

	async function refreshEntitlements(id: string) {
		const [entitlementData, usageData] = await Promise.all([
			adminApi.getTenantEntitlements(id),
			adminApi.getTenantUsage(id)
		]);
		entitlements = entitlementData;
		usage = usageData;
		selectedPlan = entitlementData.plan;
		overrideDrafts = draftsFromOverrides(entitlementData.overrides);
	}

	async function savePlan(tenantId: string) {
		if (!entitlements || selectedPlan === entitlements.plan) return;
		savingPlan = true;
		try {
			await adminApi.setTenantPlan(tenantId, { plan: selectedPlan });
			toast.success('套餐已更新');
			await refreshEntitlements(tenantId);
			await loadTenants();
			if (detail) detail = { ...detail, plan: selectedPlan };
		} catch (error) {
			toast.error(errorMessage(error));
		} finally {
			savingPlan = false;
		}
	}

	async function saveOverrides(tenantId: string) {
		if (!entitlements) return;
		const built = buildOverrideInputs(overrideDrafts, entitlements.overrides);
		if (!built.ok) {
			toast.error(built.message);
			return;
		}
		savingOverrides = true;
		try {
			const updated = await adminApi.replaceTenantQuotaOverrides(tenantId, {
				overrides: built.overrides
			});
			entitlements = updated;
			overrideDrafts = draftsFromOverrides(updated.overrides);
			usage = await adminApi.getTenantUsage(tenantId);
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

<Card.Root>
	<Card.Header class="gap-4">
		<div class="flex flex-wrap items-start justify-between gap-3">
			<div>
				<Card.Title class="text-xl">租户管理</Card.Title>
				<Card.Description>查看租户成员与用量，调整套餐、配额与启用状态。</Card.Description>
			</div>
			{#if !loading && !loadError}
				<Badge variant="secondary">{total} 个租户</Badge>
			{/if}
		</div>

		<form class="flex gap-2" onsubmit={applySearch}>
			<div class="relative flex-1">
				<SearchIcon
					class="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
				/>
				<Input bind:value={searchInput} placeholder="按名称或 slug 搜索…" class="pl-8" />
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
			{#each Array.from({ length: 4 }, (_, i) => i) as i (i)}
				<Skeleton class="h-14 w-full" />
			{/each}
		{:else if loadError}
			<div class="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-6 text-sm">
				<p class="font-medium text-destructive">加载失败</p>
				<p class="mt-1 text-muted-foreground">{loadError}</p>
				<Button variant="outline" size="sm" class="mt-3" onclick={loadTenants}>重试</Button>
			</div>
		{:else if tenants.length === 0}
			<div
				class="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground"
			>
				{activeSearch
					? '没有匹配的租户。'
					: '暂无租户；iOS 用户登录后通过 POST /tenants 创建租户。'}
			</div>
		{:else}
			<div class="overflow-x-auto">
				<table class="w-full min-w-[680px] text-sm">
					<thead>
						<tr class="border-b text-left text-muted-foreground">
							<th class="px-2 py-2 font-medium">租户</th>
							<th class="px-2 py-2 font-medium">套餐</th>
							<th class="px-2 py-2 font-medium">状态</th>
							<th class="px-2 py-2 font-medium">创建时间</th>
							<th class="px-2 py-2 text-right font-medium">操作</th>
						</tr>
					</thead>
					<tbody>
						{#each tenants as tenant (tenant.id)}
							<tr class="border-b last:border-0">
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
											variant="ghost"
											size="sm"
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
							{#if detailId === tenant.id}
								<tr class="bg-muted/40">
									<td colspan="5" class="px-4 py-3 text-xs">
										{#if detailLoading}
											<div class="flex items-center gap-2 text-muted-foreground">
												<Spinner class="size-3.5" /> 正在读取详情…
											</div>
										{:else if detail}
											<div class="flex flex-col gap-4">
												<div>
													<p class="mb-1.5 font-medium">成员</p>
													{#if detail.members.length === 0}
														<p class="text-muted-foreground">该租户暂无成员。</p>
													{:else}
														<ul class="flex flex-col gap-1.5">
															{#each detail.members as member (member.id)}
																<li class="flex flex-wrap items-center gap-2">
																	<span class="font-medium">
																		{member.displayName || '未设置昵称'}
																	</span>
																	<Badge variant="secondary">{member.role}</Badge>
																	<span class="text-muted-foreground">{member.status}</span>
																	<span class="font-mono text-muted-foreground">
																		{member.userId}
																	</span>
																</li>
															{/each}
														</ul>
													{/if}
												</div>

												{#if entitlements}
													<div class="flex flex-col gap-2 border-t pt-3">
														<div class="flex flex-wrap items-center gap-2">
															<p class="font-medium">套餐与配额</p>
															<Badge variant="outline">{entitlements.plan}</Badge>
														</div>
														{#if usage}
															<p class="text-muted-foreground">
																存储：{formatBytes(usage.storage.usedBytes)} / {formatBytes(
																	usage.storage.limitBytes
																)}
															</p>
															<p class="text-muted-foreground">
																本月 AI（{usage.ai.month}）：{formatCount(usage.ai.tokens)} / {formatCount(
																	usage.ai.limitTokens
																)} tokens · {formatCount(usage.ai.calls)} / {formatCount(
																	usage.ai.limitCalls
																)} 次
															</p>
														{/if}

														<form
															class="flex flex-wrap items-center gap-2"
															onsubmit={(event) => {
																event.preventDefault();
																void savePlan(tenant.id);
															}}
														>
															<label class="text-muted-foreground" for="tenant-plan-{tenant.id}">
																套餐
															</label>
															<select
																id="tenant-plan-{tenant.id}"
																class="h-8 rounded-md border bg-background px-2 text-xs"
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

														<form
															class="flex flex-col gap-1.5"
															onsubmit={(event) => {
																event.preventDefault();
																void saveOverrides(tenant.id);
															}}
														>
															<p class="text-muted-foreground">配额覆写（留空 = 跟随套餐）</p>
															{#each LIMIT_FIELDS as field (field.key)}
																<div class="flex flex-wrap items-center gap-2">
																	<span class="w-28">{field.label}</span>
																	<span class="w-24 text-muted-foreground">
																		默认 {formatLimit(field, planDefault(field.key))}
																	</span>
																	<Input
																		type="text"
																		inputmode="numeric"
																		class="h-8 w-32"
																		placeholder="覆盖值"
																		aria-label={`${field.label}覆写值`}
																		bind:value={overrideDrafts[field.key].value}
																	/>
																	<Input
																		type="text"
																		class="h-8 w-44"
																		placeholder="备注（可选）"
																		aria-label={`${field.label}备注`}
																		bind:value={overrideDrafts[field.key].note}
																	/>
																</div>
															{/each}
															<div>
																<Button
																	type="submit"
																	variant="outline"
																	size="sm"
																	disabled={savingOverrides}
																>
																	{#if savingOverrides}<Spinner class="size-3.5" />{/if}
																	保存配额覆写
																</Button>
															</div>
														</form>
													</div>
												{/if}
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
						void loadTenants();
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
						void loadTenants();
					}}
				>
					下一页
				</Button>
			</div>
		</Card.Footer>
	{/if}
</Card.Root>
