<script lang="ts">
	import type { Snippet } from 'svelte';
	import * as Card from '#lib/components/ui/card/index.js';

	let { title, description, children }: { title: string; description?: string; children: Snippet } =
		$props();
</script>

<div class="mx-auto grid min-h-[calc(100svh-3.5rem)] w-full max-w-md place-items-center px-4 py-10">
	<Card.Root class="w-full">
		<Card.Header>
			<Card.Title class="text-xl">{title}</Card.Title>
			{#if description}
				<Card.Description>{description}</Card.Description>
			{/if}
		</Card.Header>
		<Card.Content>
			{@render children()}
		</Card.Content>
	</Card.Root>
</div>
