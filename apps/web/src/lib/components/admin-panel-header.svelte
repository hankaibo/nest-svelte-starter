<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		title,
		description,
		badge = undefined,
		children = undefined
	}: {
		title: string;
		description?: string;
		badge?: Snippet;
		children?: Snippet;
	} = $props();
</script>

<header class="flex flex-col gap-4">
	<div class="flex flex-wrap items-start justify-between gap-3">
		<div class="min-w-0">
			<h2 class="text-base font-semibold">{title}</h2>
			{#if description}
				<p class="mt-1 text-sm text-muted-foreground">{description}</p>
			{/if}
		</div>
		{#if badge}
			{@render badge()}
		{/if}
	</div>
	{@render children?.()}
</header>
