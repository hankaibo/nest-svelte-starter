<script lang="ts">
	import { resolve } from '$app/paths';
	import { goto } from '$app/navigation';
	import { auth } from '#lib/auth.svelte.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Card from '#lib/components/ui/card/index.js';
	import Brand from '#lib/components/brand.svelte';
	import ArrowRightIcon from '@lucide/svelte/icons/arrow-right';
	import DatabaseIcon from '@lucide/svelte/icons/database';
	import KeyRoundIcon from '@lucide/svelte/icons/key-round';
	import LayersIcon from '@lucide/svelte/icons/layers';
	import MailIcon from '@lucide/svelte/icons/mail';
	import SendIcon from '@lucide/svelte/icons/send';
	import ShieldCheckIcon from '@lucide/svelte/icons/shield-check';
	import SparklesIcon from '@lucide/svelte/icons/sparkles';

	const features = [
		{
			icon: KeyRoundIcon,
			title: '开箱即用的认证',
			body: '@nestjs/authentication：Cookie 会话、JWT + 刷新令牌轮换、邮箱验证、密码重置、绑定浏览器的魔法链接，全部有 PostgreSQL 存储实现。'
		},
		{
			icon: SendIcon,
			title: '事务性 Outbox',
			body: '@nestjs/outbox + PostgreSQL：业务写入与事件在同一个事务提交，后台中继可靠投递，消费者自带 inbox 去重。'
		},
		{
			icon: MailIcon,
			title: '邮件与可观测性',
			body: '@nestjs/mail 支持 SMTP / Resend / SES / Postmark，本地用日志传输即可看到验证链接；pino 结构化日志自动脱敏 Cookie 与密码。'
		},
		{
			icon: LayersIcon,
			title: 'SvelteKit 3 + Svelte 5',
			body: '全量 Runes 语法，Tailwind CSS 4 + shadcn-svelte（nova 风格），深浅色主题、toast、表单错误与加载态一应俱全。'
		},
		{
			icon: ShieldCheckIcon,
			title: '安全默认值',
			body: 'Helmet、CSRF 来源校验、全局限流、Zod 输入校验与统一错误信封，生产环境对占位密钥和缺失 OSS 配置直接拒绝启动。'
		},
		{
			icon: DatabaseIcon,
			title: 'Drizzle + 迁移',
			body: 'Drizzle schema、SQL 迁移、seed 脚本与 e2e 测试数据库全部接好；outbox schema 也纳入同一套迁移，一条命令即可初始化。'
		}
	];
</script>

<div class="relative overflow-hidden">
	<div
		class="pointer-events-none absolute inset-x-0 top-[-10rem] -z-10 mx-auto h-[24rem] max-w-3xl rounded-full bg-primary/10 blur-3xl"
	></div>

	<section
		class="mx-auto flex w-full max-w-6xl flex-col items-center px-4 pt-20 pb-14 text-center sm:pt-28"
	>
		<Brand class="size-12 rounded-2xl [&_svg]:size-7" />
		<div class="mt-6 flex flex-wrap justify-center gap-2">
			<Badge variant="secondary">NestJS 12</Badge>
			<Badge variant="secondary">SvelteKit 3</Badge>
			<Badge variant="secondary">Svelte 5 Runes</Badge>
			<Badge variant="secondary">Tailwind CSS 4</Badge>
			<Badge variant="secondary">shadcn-svelte</Badge>
			<Badge variant="secondary">PostgreSQL</Badge>
		</div>
		<h1 class="mt-6 max-w-3xl text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
			NestJS 的「内置电池」，配上 Svelte 5 的轻快前端
		</h1>
		<p class="mt-4 max-w-2xl text-base text-pretty text-muted-foreground sm:text-lg">
			一个可以直接开工的全栈脚手架：注册登录、邮箱验证、找回密码、魔法链接、会话管理、示例笔记 CRUD
			与事务性 outbox 都已打通并有自动化测试覆盖。
		</p>
		<div class="mt-8 flex flex-wrap items-center justify-center gap-3">
			{#if auth.user}
				<Button size="lg" href="/dashboard">进入仪表盘 <ArrowRightIcon /></Button>
			{:else}
				<Button size="lg" href="/register">免费注册 <ArrowRightIcon /></Button>
				<Button size="lg" variant="outline" href="/login">登录</Button>
			{/if}
		</div>
		<p class="mt-4 text-xs text-muted-foreground">
			前后端同源部署：开发态走 Vite 代理，生产态由 SvelteKit 的 <code
				class="rounded bg-muted px-1 py-0.5"
			>
				hooks.server.ts
			</code>
			转发
			<code class="rounded bg-muted px-1 py-0.5">/api</code>
		</p>
	</section>

	<section class="mx-auto w-full max-w-6xl px-4 pb-20">
		<div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
			{#each features as feature (feature.title)}
				<Card.Root class="h-full">
					<Card.Header>
						<div class="mb-2 flex size-9 items-center justify-center rounded-lg bg-muted">
							<feature.icon class="size-4" />
						</div>
						<Card.Title class="text-base">{feature.title}</Card.Title>
					</Card.Header>
					<Card.Content>
						<p class="text-sm leading-relaxed text-muted-foreground">{feature.body}</p>
					</Card.Content>
				</Card.Root>
			{/each}
		</div>

		<Card.Root class="mt-10 overflow-hidden">
			<Card.Header>
				<Card.Title class="flex items-center gap-2 text-base">
					<SparklesIcon class="size-4" /> 三步启动
				</Card.Title>
				<Card.Description>
					需要 Node 24+、pnpm 10+，以及一个可访问的 PostgreSQL 数据库。
				</Card.Description>
			</Card.Header>
			<Card.Content>
				<pre class="overflow-x-auto rounded-lg bg-muted p-4 text-sm leading-relaxed"><code
						>pnpm install
cp .env.example .env        <span class="text-muted-foreground"
							># 填入 DATABASE_URL 与 AUTH_JWT_SECRET</span
						>
pnpm db:migrate && pnpm dev <span class="text-muted-foreground"># API :4100 · Web :5180</span></code
					></pre>
			</Card.Content>
		</Card.Root>

		{#if !auth.user}
			<div class="mt-10 flex flex-col items-center gap-3 text-center">
				<p class="text-sm text-muted-foreground">已经有账号了？</p>
				<Button variant="outline" onclick={() => goto(resolve('/(auth)/login'))}>直接登录</Button>
			</div>
		{/if}
	</section>
</div>
