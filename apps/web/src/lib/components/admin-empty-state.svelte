<script lang="ts">
	let {
		message,
		hint = undefined
	}: {
		message: string;
		hint?: string;
	} = $props();
</script>

<div class="rounded-lg border border-dashed px-4 py-10 text-center text-sm">
	<p class="text-muted-foreground">{message}</p>
	{#if hint}
		<p class="mt-1 text-xs text-muted-foreground/80">{hint}</p>
	{/if}
</div>
