<script lang="ts">
	import type { BaseProps } from '../types.js';
	import { cn } from '#lib/utils.js';
	type Props = BaseProps & { ref?: HTMLDivElement | null };

	let {
		ref = $bindable(null),
		class: className = undefined,
		children = undefined,
		...restProps
	}: Props = $props();
</script>

<div
	bind:this={ref}
	data-slot="alert-title"
	class={cn('col-start-2 line-clamp-1 min-h-4 font-medium tracking-tight', className)}
	{...restProps}
>
	{@render children?.()}
</div>
