<script lang="ts">
	import { resolve } from '$app/paths';
	import { goto } from '$app/navigation';

	// The scaffold exposes a single developer-only surface: the admin console.
	$effect(() => {
		void goto(resolve('/(admin)/dashboard'), { replaceState: true });
	});
</script>

<svelte:head>
	<title>管理控制台 · Nest × Svelte</title>
</svelte:head>
