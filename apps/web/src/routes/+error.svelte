<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Card from '#lib/components/ui/card/index.js';
</script>

<svelte:head>
	<title>{page.status} · 出错了 · Nest × Svelte Starter</title>
</svelte:head>

<div class="mx-auto flex min-h-[60svh] w-full max-w-lg items-center px-4 py-12">
	<Card.Root class="w-full">
		<Card.Header class="items-center text-center">
			<p class="text-4xl font-semibold tracking-tight text-destructive">{page.status}</p>
			<Card.Title class="mt-2 text-xl">
				{page.status === 404 ? '页面不存在' : '页面出错了'}
			</Card.Title>
			<Card.Description>
				{page.status === 404
					? '你访问的页面不存在或已被移除。'
					: (page.error?.message ?? '请求未能完成，请稍后再试。')}
			</Card.Description>
		</Card.Header>
		<Card.Footer class="justify-center">
			<Button href={resolve('/')} variant="outline">返回首页</Button>
		</Card.Footer>
	</Card.Root>
</div>
