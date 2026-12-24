<script lang="ts">
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { toast } from 'svelte-sonner';
	import { authApi } from '#lib/api/auth.js';
	import { errorMessage } from '#lib/api/client.js';
	import type { SessionInfo } from '#lib/api/types.js';
	import { auth } from '#lib/auth.svelte.js';
	import { formatDate } from '#lib/redirect.js';
	import { Alert, AlertDescription, AlertTitle } from '#lib/components/ui/alert/index.js';
	import * as Avatar from '#lib/components/ui/avatar/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Card from '#lib/components/ui/card/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import * as Field from '#lib/components/ui/field/index.js';
	import MailWarningIcon from '@lucide/svelte/icons/mail-warning';
	import MonitorSmartphoneIcon from '@lucide/svelte/icons/monitor-smartphone';

	const AVATAR_MAX_SIZE = 2 * 1024 * 1024;

	let displayName = $state(auth.user?.displayName ?? '');
	let savingProfile = $state(false);
	let sendingVerification = $state(false);
	let fileInput = $state<HTMLInputElement | null>(null);
	let uploadingAvatar = $state(false);
	let removingAvatar = $state(false);

	const avatarInitials = $derived(
		(auth.user?.displayName || auth.user?.email || '?').trim().slice(0, 2).toUpperCase()
	);

	let sessions = $state<SessionInfo[]>([]);
	let loadingSessions = $state(true);
	let revokingId = $state<string | null>(null);
	let revokingAll = $state(false);

	onMount(() => {
		void loadSessions();
	});

	async function loadSessions() {
		loadingSessions = true;
		try {
			sessions = await authApi.listSessions();
		} catch (error) {
			toast.error(errorMessage(error));
		} finally {
			loadingSessions = false;
		}
	}

	async function saveProfile(event: SubmitEvent) {
		event.preventDefault();
		savingProfile = true;
		try {
			const user = await authApi.updateProfile({ displayName: displayName.trim() });
			auth.setUser(user);
			toast.success('昵称已更新');
		} catch (error) {
			toast.error(errorMessage(error));
		} finally {
			savingProfile = false;
		}
	}

	async function handleAvatarChange(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		if (file.size > AVATAR_MAX_SIZE) {
			toast.error('图片不能超过 2 MB');
			return;
		}
		uploadingAvatar = true;
		try {
			const user = await authApi.uploadAvatar(file);
			auth.setUser(user);
			toast.success('头像已更新');
		} catch (error) {
			toast.error(errorMessage(error));
		} finally {
			uploadingAvatar = false;
		}
	}

	async function removeAvatar() {
		removingAvatar = true;
		try {
			const user = await authApi.removeAvatar();
			auth.setUser(user);
			toast.success('头像已移除');
		} catch (error) {
			toast.error(errorMessage(error));
		} finally {
			removingAvatar = false;
		}
	}

	async function resendVerification() {
		sendingVerification = true;
		try {
			await authApi.sendVerification();
			toast.success('验证邮件已发送（开发环境可在 API 日志中查看链接）');
		} catch (error) {
			toast.error(errorMessage(error));
		} finally {
			sendingVerification = false;
		}
	}

	async function revokeSession(session: SessionInfo) {
		revokingId = session.id;
		try {
			await authApi.revokeSession(session.id);
			sessions = sessions.filter((item) => item.id !== session.id);
			toast.success('该会话已撤销');
			await auth.refresh();
			if (!auth.user) {
				await goto(resolve('/(auth)/login'));
			}
		} catch (error) {
			toast.error(errorMessage(error));
		} finally {
			revokingId = null;
		}
	}

	async function revokeAll() {
		if (!window.confirm('将退出所有设备上的登录，确定继续吗？')) {
			return;
		}
		revokingAll = true;
		try {
			await authApi.signOutEverywhere();
			auth.setUser(null);
			toast.success('已退出所有设备');
			await goto(resolve('/(auth)/login'));
		} catch (error) {
			toast.error(errorMessage(error));
		} finally {
			revokingAll = false;
		}
	}
</script>

<div class="flex flex-col gap-5">
	{#if auth.user && !auth.user.emailVerified}
		<Alert>
			<MailWarningIcon />
			<AlertTitle>邮箱尚未验证</AlertTitle>
			<AlertDescription>
				<p>验证后账号会更安全，也便于日后找回密码。</p>
				<Button
					variant="outline"
					size="sm"
					class="mt-2"
					disabled={sendingVerification}
					onclick={resendVerification}
				>
					{sendingVerification ? '正在发送…' : '重新发送验证邮件'}
				</Button>
			</AlertDescription>
		</Alert>
	{/if}

	<Card.Root>
		<Card.Header>
			<Card.Title class="text-base">个人资料</Card.Title>
			<Card.Description>{auth.user?.email}</Card.Description>
		</Card.Header>
		<Card.Content>
			<div class="flex flex-wrap items-center gap-3 pb-1">
				<Avatar.Root class="size-14">
					{#if auth.user?.avatarUrl}
						<Avatar.Image src={auth.user.avatarUrl} alt="头像" />
					{/if}
					<Avatar.Fallback>{avatarInitials}</Avatar.Fallback>
				</Avatar.Root>
				<div class="flex flex-wrap items-center gap-2">
					<Input
						bind:ref={fileInput}
						type="file"
						accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
						class="hidden"
						aria-label="选择头像图片"
						onchange={handleAvatarChange}
					/>
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={uploadingAvatar || removingAvatar}
						onclick={() => fileInput?.click()}
					>
						{uploadingAvatar ? '上传中…' : '上传头像'}
					</Button>
					{#if auth.user?.avatarKey}
						<Button
							type="button"
							variant="ghost"
							size="sm"
							disabled={uploadingAvatar || removingAvatar}
							onclick={removeAvatar}
						>
							{removingAvatar ? '移除中…' : '移除头像'}
						</Button>
					{/if}
				</div>
			</div>
			<form class="flex flex-col gap-3" onsubmit={saveProfile}>
				<Field.Field>
					<Field.Label for="display-name">昵称</Field.Label>
					<Input
						id="display-name"
						placeholder="怎么称呼你？"
						bind:value={displayName}
						maxlength={80}
					/>
				</Field.Field>
				<div class="flex justify-end">
					<Button type="submit" size="sm" disabled={savingProfile}>
						{savingProfile ? '正在保存…' : '保存'}
					</Button>
				</div>
			</form>
		</Card.Content>
	</Card.Root>

	<Card.Root>
		<Card.Header>
			<div class="flex items-center gap-2">
				<MonitorSmartphoneIcon class="size-4 text-muted-foreground" />
				<Card.Title class="text-base">登录会话</Card.Title>
			</div>
			<Card.Description>每个浏览器一个独立会话，可随时单独撤销。</Card.Description>
		</Card.Header>
		<Card.Content class="flex flex-col gap-3">
			{#if loadingSessions}
				<Skeleton class="h-14 w-full" />
				<Skeleton class="h-14 w-full" />
			{:else if sessions.length === 0}
				<p class="text-sm text-muted-foreground">当前没有活跃会话。</p>
			{:else}
				<ul class="flex flex-col gap-2">
					{#each sessions as session (session.id)}
						<li
							class="flex items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-sm"
						>
							<div class="min-w-0">
								<p class="font-medium">最近活跃 {formatDate(session.lastActiveAt)}</p>
								<p class="truncate text-xs text-muted-foreground">
									创建于 {formatDate(session.createdAt)}
								</p>
							</div>
							<Button
								variant="outline"
								size="sm"
								disabled={revokingId === session.id}
								onclick={() => revokeSession(session)}
							>
								{revokingId === session.id ? '撤销中…' : '撤销'}
							</Button>
						</li>
					{/each}
				</ul>
			{/if}

			<Button variant="destructive" class="mt-1 w-full" disabled={revokingAll} onclick={revokeAll}>
				{revokingAll ? '正在退出…' : '退出所有设备'}
			</Button>
		</Card.Content>
	</Card.Root>
</div>
