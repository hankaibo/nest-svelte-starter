<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.js';

	let {
		page,
		total,
		hasNextPage,
		disabled = false,
		onPrev,
		onNext
	}: {
		page: number;
		total: number;
		hasNextPage: boolean;
		disabled?: boolean;
		onPrev: () => void;
		onNext: () => void;
	} = $props();
</script>

{#if page > 1 || hasNextPage}
	<div class="flex items-center justify-between gap-3 border-t pt-4 text-sm">
		<p class="text-muted-foreground">第 {page} 页 · 共 {total} 条</p>
		<div class="flex gap-2">
			<Button variant="outline" size="sm" disabled={disabled || page <= 1} onclick={onPrev}>
				上一页
			</Button>
			<Button variant="outline" size="sm" disabled={disabled || !hasNextPage} onclick={onNext}>
				下一页
			</Button>
		</div>
	</div>
{/if}
