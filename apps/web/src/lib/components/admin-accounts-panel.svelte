<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { auth } from '#lib/auth.svelte.js';
	import { adminApi } from '#lib/api/admin.js';
	import { adminAuthApi } from '#lib/api/admin-auth.js';
	import { errorMessage } from '#lib/api/client.js';
	import type { AdminPlatformAuditEvent, AdminUser } from '#lib/api/types.js';
	import AdminErrorState from '#lib/components/admin-error-state.svelte';
	import AdminPanelHeader from '#lib/components/admin-panel-header.svelte';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Card from '#lib/components/ui/card/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import { Spinner } from '#lib/components/ui/spinner/index.js';

	let admins = $state<AdminUser[]>([]);
	let loading = $state(false);
	let loadError = $state('');

	let currentPassword = $state('');
	let newPassword = $state('');
	let changingPassword = $state(false);

	let createEmail = $state('');
	let createName = $state('');
	let createPassword = $state('');
	let creating = $state(false);

	let resetDrafts = $state<Record<string, string>>({});
	let busyId = $state<string | null>(null);

	let auditEvents = $state<AdminPlatformAuditEvent[]>([]);
	let auditLimit = $state(20);
	let auditLoading = $state(false);
	let auditError = $state('');
	let auditRequestId = 0;

	const isSuperadmin = $derived(auth.user?.role === 'superadmin');

	const auditActionLabels: Record<string, string> = {
		'platform_admin.created': '创建管理员',
		'platform_admin.enabled': '启用管理员',
		'platform_admin.disabled': '停用管理员',
		'platform_admin.password_reset': '重置管理员密码',
		'platform_admin.password_changed': '修改本人密码'
	};

	function adminLabel(admin: { email: string; displayName: string | null }): string {
		return admin.displayName ? `${admin.displayName}（${admin.email}）` : admin.email;
	}

	async function loadAdmins() {
		if (!isSuperadmin) {
			admins = [];
			return;
		}
		loading = true;
		loadError = '';
		try {
			admins = await adminApi.listAdmins();
		} catch (error) {
			loadError = errorMessage(error);
		} finally {
			loading = false;
		}
	}

	async function loadAuditEvents() {
		if (!isSuperadmin) {
			auditEvents = [];
			return;
		}
		const requestId = ++auditRequestId;
		auditLoading = true;
		auditError = '';
		try {
			const data = await adminApi.listPlatformAuditEvents({ limit: auditLimit });
			if (requestId !== auditRequestId) return;
			auditEvents = data;
		} catch (error) {
			if (requestId !== auditRequestId) return;
			auditError = errorMessage(error);
		} finally {
			if (requestId === auditRequestId) auditLoading = false;
		}
	}

	onMount(() => {
		void loadAdmins();
		void loadAuditEvents();
	});

	async function changeOwnPassword(event: SubmitEvent) {
		event.preventDefault();
		if (!currentPassword || newPassword.length < 12) {
			toast.error('请输入当前密码，新密码至少 12 位（需含大小写、数字和符号）');
			return;
		}
		changingPassword = true;
		try {
			const result = await adminAuthApi.changePassword({ currentPassword, newPassword });
			auth.setUser(result.user);
			currentPassword = '';
			newPassword = '';
			void loadAuditEvents();
			toast.success('密码已修改，其他会话已失效');
		} catch (error) {
			toast.error(errorMessage(error));
		} finally {
			changingPassword = false;
		}
	}

	async function createAdmin(event: SubmitEvent) {
		event.preventDefault();
		if (!createEmail.trim() || createPassword.length < 12) {
			toast.error('请填写管理员邮箱，密码至少 12 位（需含大小写、数字和符号）');
			return;
		}
		creating = true;
		try {
			const displayName = createName.trim();
			const created = await adminApi.createAdmin({
				email: createEmail.trim(),
				password: createPassword,
				...(displayName ? { displayName } : {})
			});
			admins = [...admins, created].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
			createEmail = '';
			createName = '';
			createPassword = '';
			void loadAuditEvents();
			toast.success('管理员已创建（默认角色为普通管理员）');
		} catch (error) {
			toast.error(errorMessage(error));
		} finally {
			creating = false;
		}
	}

	async function toggleAdmin(admin: AdminUser) {
		busyId = admin.id;
		try {
			const updated = await adminApi.setAdminStatus(admin.id, { disabled: !admin.disabledAt });
			admins = admins.map((item) => (item.id === updated.id ? updated : item));
			void loadAuditEvents();
			toast.success(updated.disabledAt ? '管理员已停用' : '管理员已启用');
		} catch (error) {
			toast.error(errorMessage(error));
		} finally {
			busyId = null;
		}
	}

	async function resetPassword(admin: AdminUser) {
		if (admin.id === auth.user?.id) {
			toast.error('请在页面顶部使用“修改我的密码”');
			return;
		}
		const password = (resetDrafts[admin.id] ?? '').trim();
		if (password.length < 12) {
			toast.error('重置密码至少 12 位（需含大小写、数字和符号）');
			return;
		}
		if (
			admin.role === 'superadmin' &&
			!confirm(`确定要重置超级管理员 ${admin.email} 的密码吗？该账号的所有登录会话将立即失效。`)
		) {
			return;
		}
		busyId = admin.id;
		try {
			const updated = await adminApi.resetAdminPassword(admin.id, { password });
			admins = admins.map((item) => (item.id === updated.id ? updated : item));
			resetDrafts = { ...resetDrafts, [admin.id]: '' };
			void loadAuditEvents();
			toast.success('密码已重置，该管理员的已有登录会话已失效');
		} catch (error) {
			toast.error(errorMessage(error));
		} finally {
			busyId = null;
		}
	}
</script>

<div class="flex flex-col gap-6">
	<AdminPanelHeader
		title="管理员与密码"
		description="修改当前管理员密码；超级管理员可创建、停用管理员并重置其密码。所有治理操作都会写入平台审计日志，并展示在下方最近记录中。"
	>
		{#snippet badge()}
			<Badge variant="outline">{isSuperadmin ? '超级管理员' : '普通管理员'}</Badge>
		{/snippet}
	</AdminPanelHeader>

	<Card.Root>
		<Card.Header>
			<Card.Title>修改我的密码</Card.Title>
			<Card.Description>修改后旧令牌立即失效，并返回新的登录令牌。</Card.Description>
		</Card.Header>
		<Card.Content>
			<form class="flex max-w-md flex-col gap-3" onsubmit={changeOwnPassword}>
				<label class="flex flex-col gap-1.5 text-sm">
					<span class="font-medium">当前密码</span>
					<Input
						type="password"
						autocomplete="current-password"
						placeholder="输入当前密码"
						bind:value={currentPassword}
					/>
				</label>
				<label class="flex flex-col gap-1.5 text-sm">
					<span class="font-medium">新密码</span>
					<Input
						type="password"
						autocomplete="new-password"
						placeholder="至少 12 位，含大小写、数字和符号"
						bind:value={newPassword}
					/>
				</label>
				<div>
					<Button type="submit" disabled={changingPassword}>
						{#if changingPassword}<Spinner class="size-3.5" />{/if}
						修改密码
					</Button>
				</div>
			</form>
		</Card.Content>
	</Card.Root>

	{#if !isSuperadmin}
		<p class="rounded-lg border px-4 py-4 text-sm text-muted-foreground">
			只有超级管理员可以查看和管理其他平台管理员。
		</p>
	{:else}
		<Card.Root>
			<Card.Header>
				<Card.Title>新增管理员</Card.Title>
				<Card.Description>
					新管理员默认是普通管理员，可访问平台管理接口，但不能管理其他管理员。
				</Card.Description>
			</Card.Header>
			<Card.Content>
				<form class="flex flex-col gap-3" onsubmit={createAdmin}>
					<div class="grid gap-3 sm:grid-cols-3">
						<label class="flex flex-col gap-1.5 text-sm">
							<span class="font-medium">邮箱</span>
							<Input
								type="email"
								autocomplete="off"
								placeholder="admin@example.com"
								bind:value={createEmail}
							/>
						</label>
						<label class="flex flex-col gap-1.5 text-sm">
							<span class="font-medium">显示名（可选）</span>
							<Input autocomplete="off" placeholder="运营管理员" bind:value={createName} />
						</label>
						<label class="flex flex-col gap-1.5 text-sm">
							<span class="font-medium">初始密码</span>
							<Input
								type="password"
								autocomplete="new-password"
								placeholder="至少 12 位强密码"
								bind:value={createPassword}
							/>
						</label>
					</div>
					<div>
						<Button type="submit" disabled={creating}>
							{#if creating}<Spinner class="size-3.5" />{/if}
							创建管理员
						</Button>
					</div>
				</form>
			</Card.Content>
		</Card.Root>

		<Card.Root>
			<Card.Header>
				<Card.Title>平台管理员</Card.Title>
				<Card.Description>停用或重置密码会让该管理员已签发的令牌立即失效。</Card.Description>
			</Card.Header>
			<Card.Content>
				{#if loading}
					<div class="flex flex-col gap-2">
						<Skeleton class="h-16 w-full" />
						<Skeleton class="h-16 w-full" />
					</div>
				{:else if loadError}
					<AdminErrorState message={loadError} onRetry={() => void loadAdmins()} />
				{:else if admins.length === 0}
					<p class="text-sm text-muted-foreground">没有平台管理员。</p>
				{:else}
					<ul class="flex flex-col gap-3">
						{#each admins as admin (admin.id)}
							<li class="rounded-lg border p-3">
								<div class="flex flex-wrap items-start justify-between gap-3">
									<div class="min-w-0">
										<div class="flex flex-wrap items-center gap-2">
											<span class="font-medium">{admin.displayName || admin.email}</span>
											<Badge variant={admin.role === 'superadmin' ? 'default' : 'secondary'}>
												{admin.role === 'superadmin' ? '超级管理员' : '管理员'}
											</Badge>
											<Badge variant={admin.disabledAt ? 'destructive' : 'outline'}>
												{admin.disabledAt ? '已停用' : '活跃'}
											</Badge>
											{#if admin.id === auth.user?.id}
												<Badge variant="outline">当前账号</Badge>
											{/if}
										</div>
										<p class="mt-1 text-sm text-muted-foreground">{admin.email}</p>
										<p class="mt-1 text-xs text-muted-foreground">
											创建于 {new Date(admin.createdAt).toLocaleString('zh-CN')}
										</p>
									</div>
									<Button
										type="button"
										variant={admin.disabledAt ? 'outline' : 'destructive'}
										size="sm"
										disabled={busyId !== null || admin.id === auth.user?.id}
										onclick={() => void toggleAdmin(admin)}
									>
										{#if busyId === admin.id}<Spinner class="size-3.5" />{/if}
										{admin.disabledAt ? '启用' : '停用'}
									</Button>
								</div>
								<div class="mt-3 flex flex-wrap items-center gap-2">
									<Input
										type="password"
										autocomplete="new-password"
										class="h-8 max-w-xs"
										placeholder={admin.id === auth.user?.id
											? '请使用上方“修改我的密码”'
											: '输入强密码以重置该管理员密码'}
										aria-label={`重置 ${admin.email} 的密码`}
										disabled={admin.id === auth.user?.id}
										bind:value={resetDrafts[admin.id]}
									/>
									<Button
										type="button"
										variant="outline"
										size="sm"
										disabled={busyId !== null || admin.id === auth.user?.id}
										onclick={() => void resetPassword(admin)}
									>
										重置密码
									</Button>
								</div>
							</li>
						{/each}
					</ul>
				{/if}
			</Card.Content>
		</Card.Root>

		<Card.Root>
			<Card.Header>
				<div class="flex flex-wrap items-start justify-between gap-3">
					<div>
						<Card.Title>平台治理审计</Card.Title>
						<Card.Description>
							最近 {auditLimit} 条平台管理员治理操作（仅超级管理员可见）。
						</Card.Description>
					</div>
					<label class="flex items-center gap-2 text-xs text-muted-foreground">
						<span>显示条数</span>
						<select
							class="h-8 rounded-md border bg-background px-2 text-xs"
							aria-label="平台治理审计显示条数"
							value={auditLimit}
							disabled={auditLoading}
							onchange={(event) => {
								auditLimit = Number(event.currentTarget.value);
								void loadAuditEvents();
							}}
						>
							<option value={20}>最近 20 条</option>
							<option value={50}>最近 50 条</option>
							<option value={100}>最近 100 条</option>
						</select>
					</label>
				</div>
			</Card.Header>
			<Card.Content>
				{#if auditLoading}
					<div class="flex flex-col gap-2">
						<Skeleton class="h-12 w-full" />
						<Skeleton class="h-12 w-full" />
					</div>
				{:else if auditError}
					<AdminErrorState message={auditError} onRetry={() => void loadAuditEvents()} />
				{:else if auditEvents.length === 0}
					<p class="text-sm text-muted-foreground">暂无治理操作记录。</p>
				{:else}
					<ul class="flex flex-col divide-y">
						{#each auditEvents as entry (entry.id)}
							<li class="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
								<div class="flex flex-wrap items-center justify-between gap-2">
									<span class="text-sm font-medium">
										{auditActionLabels[entry.action] ?? entry.action}
									</span>
									<span class="text-xs text-muted-foreground">
										{new Date(entry.createdAt).toLocaleString('zh-CN')}
									</span>
								</div>
								<p class="text-xs text-muted-foreground">
									{adminLabel({ email: entry.actorEmail, displayName: entry.actorDisplayName })}
									→
									{adminLabel({ email: entry.targetEmail, displayName: entry.targetDisplayName })}
								</p>
							</li>
						{/each}
					</ul>
				{/if}
			</Card.Content>
		</Card.Root>
	{/if}
</div>
