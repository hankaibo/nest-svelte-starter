<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.js';

	let {
		message,
		onRetry,
		title = '加载失败'
	}: {
		message: string;
		onRetry: () => void;
		title?: string;
	} = $props();
</script>

<div
	class="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-6 text-sm"
	role="alert"
>
	<p class="font-medium text-destructive">{title}</p>
	<p class="mt-1 text-muted-foreground">{message}</p>
	<Button variant="outline" size="sm" class="mt-3" onclick={onRetry}>重试</Button>
</div>
