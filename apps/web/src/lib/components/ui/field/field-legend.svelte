<script lang="ts">
	import type { BaseProps } from '../types.js';
	import { cn } from '#lib/utils.js';

	type Props = BaseProps & { variant?: 'legend' | 'label' };
	let {
		class: className = undefined,
		variant = 'legend',
		children = undefined,
		...restProps
	}: Props = $props();
</script>

<legend
	data-slot="field-legend"
	data-variant={variant}
	class={cn(
		'mb-3 font-medium',
		'data-[variant=legend]:text-base',
		'data-[variant=label]:text-sm',
		className
	)}
	{...restProps}
>
	{@render children?.()}
</legend>
