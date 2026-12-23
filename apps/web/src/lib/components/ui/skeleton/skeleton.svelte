<script lang="ts">
	import type { BaseProps } from '../types.js';
	import { cn } from '#lib/utils.js';
	type Props = BaseProps & { ref?: HTMLDivElement | null };
	let { ref = $bindable(null), class: className = undefined, ...restProps }: Props = $props();
</script>

<div
	bind:this={ref}
	data-slot="skeleton"
	class={cn('animate-pulse rounded-md bg-muted', className)}
	{...restProps}
></div>
