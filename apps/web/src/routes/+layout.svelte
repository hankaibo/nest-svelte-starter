<script lang="ts">
	import './layout.css';
	import { onMount } from 'svelte';
	import { ModeWatcher } from 'mode-watcher';
	import favicon from '#lib/assets/favicon.svg';
	import { auth } from '#lib/auth.svelte.js';
	import Header from '#lib/components/header.svelte';
	import { Toaster } from '#lib/components/ui/sonner/index.js';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	onMount(() => {
		void auth.init();
	});
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<title>Nest × Svelte Starter</title>
</svelte:head>

<ModeWatcher />
<div class="flex min-h-svh flex-col">
	<Header />
	<main class="flex-1">
		{@render children()}
	</main>
</div>
<Toaster richColors position="top-center" />
