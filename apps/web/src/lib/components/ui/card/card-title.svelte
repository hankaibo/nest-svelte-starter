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
	data-slot="card-title"
	class={cn('leading-none font-semibold', className)}
	{...restProps}
>
	{@render children?.()}
</div>
