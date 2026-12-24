<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import {
		buildAiFeatureInput,
		formatAiTimeout,
		formatMaxOutputTokens,
		maskApiKey
	} from '#lib/ai.js';
	import { adminApi } from '#lib/api/admin.js';
	import { errorMessage } from '#lib/api/client.js';
	import type { AiFeature, AiProvider } from '#lib/api/types.js';
	import AdminErrorState from '#lib/components/admin-error-state.svelte';
	import AdminPanelHeader from '#lib/components/admin-panel-header.svelte';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Card from '#lib/components/ui/card/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import { Spinner } from '#lib/components/ui/spinner/index.js';

	let providers = $state<AiProvider[]>([]);
	let features = $state<AiFeature[]>([]);
	let loading = $state(true);
	let loadError = $state('');

	// New provider form.
	let providerName = $state('');
	let providerBaseUrl = $state('');
	let providerApiKey = $state('');
	let creatingProvider = $state(false);

	// Per-provider actions.
	let keyDrafts = $state<Record<string, string>>({});
	let busyProviderId = $state<string | null>(null);
	let testingProviderId = $state<string | null>(null);
	let testSummaries = $state<Record<string, string>>({});

	// Feature upsert form (also used to edit an existing feature).
	let editingCode = $state<string | null>(null);
	let featureCode = $state('');
	let featureProviderId = $state('');
	let featureModel = $state('');
	let featureMaxOutputTokens = $state('');
	let featureTimeoutMs = $state('30000');
	let featureEnabled = $state(true);
	let savingFeature = $state(false);

	const providerNameOf = (id: string) =>
		providers.find((provider) => provider.id === id)?.name ?? id;

	async function loadAi() {
		loading = true;
		loadError = '';
		try {
			const [providerRows, featureRows] = await Promise.all([
				adminApi.listAiProviders(),
				adminApi.listAiFeatures()
			]);
			providers = providerRows;
			features = featureRows;
			if (!featureProviderId && providerRows.length > 0) {
				featureProviderId = providerRows[0].id;
			}
		} catch (error) {
			loadError = errorMessage(error);
		} finally {
			loading = false;
		}
	}

	onMount(() => {
		void loadAi();
	});

	async function createProvider(event: SubmitEvent) {
		event.preventDefault();
		if (!providerName.trim() || !providerBaseUrl.trim() || providerApiKey.length < 8) {
			toast.error('请填写名称、Base URL 和至少 8 位的 API Key');
			return;
		}
		creatingProvider = true;
		try {
			const created = await adminApi.createAiProvider({
				name: providerName.trim(),
				kind: 'openai-compatible',
				baseUrl: providerBaseUrl.trim(),
				apiKey: providerApiKey,
				enabled: true
			});
			providers = [...providers, created].sort((a, b) => a.name.localeCompare(b.name));
			providerName = '';
			providerBaseUrl = '';
			providerApiKey = '';
			toast.success('供应商已创建，需重启 API 后新路由才会加载');
		} catch (error) {
			toast.error(errorMessage(error));
		} finally {
			creatingProvider = false;
		}
	}

	async function toggleProvider(provider: AiProvider) {
		busyProviderId = provider.id;
		try {
			const updated = await adminApi.updateAiProvider(provider.id, {
				enabled: !provider.enabled
			});
			providers = providers.map((item) => (item.id === updated.id ? updated : item));
			toast.success(updated.enabled ? '供应商已启用' : '供应商已停用');
		} catch (error) {
			toast.error(errorMessage(error));
		} finally {
			busyProviderId = null;
		}
	}

	async function rotateKey(provider: AiProvider) {
		const nextKey = (keyDrafts[provider.id] ?? '').trim();
		if (nextKey.length < 8) {
			toast.error('新的 API Key 至少 8 位');
			return;
		}
		busyProviderId = provider.id;
		try {
			const updated = await adminApi.updateAiProvider(provider.id, { apiKey: nextKey });
			providers = providers.map((item) => (item.id === updated.id ? updated : item));
			keyDrafts = { ...keyDrafts, [provider.id]: '' };
			toast.success('密钥已轮换，需重启 API 后生效');
		} catch (error) {
			toast.error(errorMessage(error));
		} finally {
			busyProviderId = null;
		}
	}

	async function testProvider(provider: AiProvider) {
		testingProviderId = provider.id;
		try {
			const result = await adminApi.testAiProvider(provider.id, {});
			const summary = `${result.model} · ${result.latencyMs} ms · ${result.usage.totalTokens} tokens`;
			testSummaries = { ...testSummaries, [provider.id]: `测试通过：${summary}` };
			toast.success(`供应商测试通过（${result.model}）`);
		} catch (error) {
			const message = errorMessage(error);
			testSummaries = { ...testSummaries, [provider.id]: `测试失败：${message}` };
			toast.error(message);
		} finally {
			testingProviderId = null;
		}
	}

	function startEditFeature(feature: AiFeature) {
		editingCode = feature.code;
		featureCode = feature.code;
		featureProviderId = feature.providerId;
		featureModel = feature.model;
		featureMaxOutputTokens =
			feature.maxOutputTokens === null ? '' : String(feature.maxOutputTokens);
		featureTimeoutMs = String(feature.timeoutMs);
		featureEnabled = feature.enabled;
	}

	function resetFeatureForm() {
		editingCode = null;
		featureCode = '';
		featureProviderId = providers[0]?.id ?? '';
		featureModel = '';
		featureMaxOutputTokens = '';
		featureTimeoutMs = '30000';
		featureEnabled = true;
	}

	async function saveFeature(event: SubmitEvent) {
		event.preventDefault();
		const built = buildAiFeatureInput({
			code: featureCode,
			providerId: featureProviderId,
			model: featureModel,
			maxOutputTokens: featureMaxOutputTokens,
			timeoutMs: featureTimeoutMs,
			enabled: featureEnabled
		});
		if (!built.ok) {
			toast.error(built.error);
			return;
		}
		savingFeature = true;
		try {
			const saved = await adminApi.upsertAiFeature(featureCode.trim(), built.input);
			features = [...features.filter((item) => item.code !== saved.code), saved].sort((a, b) =>
				a.code.localeCompare(b.code)
			);
			toast.success('AI 功能已保存；模型、供应商或新增功能需重启 API 后生效');
			resetFeatureForm();
		} catch (error) {
			toast.error(errorMessage(error));
		} finally {
			savingFeature = false;
		}
	}
</script>

{#snippet providerList()}
	{#if providers.length === 0}
		<p class="text-sm text-muted-foreground">尚未配置 AI 供应商。</p>
	{:else}
		<ul class="flex flex-col gap-3">
			{#each providers as provider (provider.id)}
				<li class="rounded-lg border p-3">
					<div class="flex flex-wrap items-center justify-between gap-2">
						<div class="min-w-0">
							<div class="flex flex-wrap items-center gap-2">
								<span class="font-medium">{provider.name}</span>
								<Badge variant={provider.enabled ? 'default' : 'secondary'}>
									{provider.enabled ? '已启用' : '已停用'}
								</Badge>
								<Badge variant="outline">{provider.kind}</Badge>
							</div>
							<p class="mt-1 truncate font-mono text-xs text-muted-foreground">
								{provider.baseUrl}
							</p>
							<p class="mt-1 text-xs text-muted-foreground">
								API Key：{maskApiKey(provider.apiKeyLast4)}
							</p>
						</div>
						<div class="flex flex-wrap gap-2">
							<Button
								type="button"
								variant="outline"
								size="sm"
								disabled={testingProviderId !== null || busyProviderId !== null}
								onclick={() => void testProvider(provider)}
							>
								{#if testingProviderId === provider.id}<Spinner class="size-3.5" />{/if}
								测试
							</Button>
							<Button
								type="button"
								variant="outline"
								size="sm"
								disabled={busyProviderId !== null || testingProviderId !== null}
								onclick={() => void toggleProvider(provider)}
							>
								{#if busyProviderId === provider.id}<Spinner class="size-3.5" />{/if}
								{provider.enabled ? '停用' : '启用'}
							</Button>
						</div>
					</div>
					<div class="mt-3 flex flex-wrap items-center gap-2">
						<Input
							type="password"
							autocomplete="off"
							class="h-8 max-w-xs"
							placeholder="输入新 API Key 以轮换"
							aria-label={`${provider.name} 新 API Key`}
							bind:value={keyDrafts[provider.id]}
						/>
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={busyProviderId !== null || testingProviderId !== null}
							onclick={() => void rotateKey(provider)}
						>
							轮换密钥
						</Button>
					</div>
					{#if testSummaries[provider.id]}
						<p class="mt-2 text-xs text-muted-foreground">{testSummaries[provider.id]}</p>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
{/snippet}

{#snippet featureList()}
	{#if features.length === 0}
		<p class="text-sm text-muted-foreground">尚未配置 AI 功能。</p>
	{:else}
		<ul class="flex flex-col gap-2">
			{#each features as feature (feature.code)}
				<li class="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
					<div class="min-w-0">
						<div class="flex flex-wrap items-center gap-2">
							<span class="font-mono text-sm font-medium">{feature.code}</span>
							<Badge variant={feature.enabled ? 'default' : 'secondary'}>
								{feature.enabled ? '已启用' : '已停用'}
							</Badge>
						</div>
						<p class="mt-1 text-xs text-muted-foreground">
							{providerNameOf(feature.providerId)} · {feature.model} · 超时 {formatAiTimeout(
								feature.timeoutMs
							)} · 最大输出 {formatMaxOutputTokens(feature.maxOutputTokens)}
						</p>
					</div>
					<Button
						type="button"
						variant="outline"
						size="sm"
						onclick={() => startEditFeature(feature)}
					>
						编辑
					</Button>
				</li>
			{/each}
		</ul>
	{/if}
{/snippet}

<Card.Root class="w-full">
	<Card.Header>
		<AdminPanelHeader
			title="AI 能力与模型配置"
			description="API Key 只写不读，仅展示末四位；供应商与功能挂在平台级，租户调用时按订阅配额计量。模型、密钥、Base URL 变更或新增功能后需重启 API 生效，启用状态 / 超时 / 最大输出即时生效。"
		>
			{#snippet badge()}
				{#if !loading && !loadError}
					<Badge variant="secondary">{providers.length} 个供应商 · {features.length} 个功能</Badge>
				{/if}
			{/snippet}
		</AdminPanelHeader>
	</Card.Header>
	<Card.Content class="flex flex-col gap-6">
		{#if loading}
			<Skeleton class="h-40 w-full" />
		{:else if loadError}
			<AdminErrorState message={loadError} onRetry={() => void loadAi()} />
		{:else}
			<section class="flex flex-col gap-3">
				<div class="flex items-center justify-between gap-2">
					<h3 class="text-sm font-medium">供应商</h3>
					<Button type="button" variant="outline" size="sm" onclick={() => void loadAi()}>
						刷新
					</Button>
				</div>
				{@render providerList()}
				<form
					class="flex flex-col gap-2 rounded-lg border border-dashed p-3"
					onsubmit={createProvider}
				>
					<p class="text-sm font-medium">新增供应商</p>
					<div class="grid gap-2 sm:grid-cols-3">
						<Input
							placeholder="名称（如 DeepSeek）"
							aria-label="供应商名称"
							bind:value={providerName}
						/>
						<Input
							placeholder="Base URL（https://…/v1）"
							aria-label="供应商 Base URL"
							bind:value={providerBaseUrl}
						/>
						<Input
							type="password"
							autocomplete="off"
							placeholder="API Key"
							aria-label="供应商 API Key"
							bind:value={providerApiKey}
						/>
					</div>
					<div>
						<Button type="submit" size="sm" disabled={creatingProvider}>
							{#if creatingProvider}<Spinner class="size-3.5" />{/if}
							创建供应商
						</Button>
					</div>
				</form>
			</section>

			<section class="flex flex-col gap-3">
				<h3 class="text-sm font-medium">功能路由（业务调用时用 code 作为 feature）</h3>
				{@render featureList()}
				<form
					class="flex flex-col gap-2 rounded-lg border border-dashed p-3"
					onsubmit={saveFeature}
				>
					<p class="text-sm font-medium">
						{editingCode ? `编辑功能：${editingCode}` : '新增或覆盖功能'}
					</p>
					<div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
						<Input
							placeholder="功能标识（receipt_parse）"
							aria-label="功能标识"
							disabled={editingCode !== null}
							bind:value={featureCode}
						/>
						<select
							class="h-8 w-full rounded-md border bg-background px-2 text-xs"
							aria-label="供应商"
							bind:value={featureProviderId}
						>
							{#each providers as provider (provider.id)}
								<option value={provider.id}>{provider.name}</option>
							{/each}
						</select>
						<Input placeholder="模型名" aria-label="模型名" bind:value={featureModel} />
						<Input
							inputmode="numeric"
							placeholder="最大输出（留空=默认）"
							aria-label="最大输出 Token"
							bind:value={featureMaxOutputTokens}
						/>
						<Input
							inputmode="numeric"
							placeholder="超时毫秒（默认 30000）"
							aria-label="超时毫秒"
							bind:value={featureTimeoutMs}
						/>
					</div>
					<div class="flex flex-wrap items-center gap-3">
						<label class="flex items-center gap-1.5 text-xs">
							<input type="checkbox" bind:checked={featureEnabled} /> 启用
						</label>
						<Button type="submit" size="sm" disabled={savingFeature || providers.length === 0}>
							{#if savingFeature}<Spinner class="size-3.5" />{/if}
							保存功能
						</Button>
						{#if editingCode}
							<Button type="button" variant="outline" size="sm" onclick={resetFeatureForm}>
								取消编辑
							</Button>
						{/if}
					</div>
				</form>
			</section>
		{/if}
	</Card.Content>
</Card.Root>
