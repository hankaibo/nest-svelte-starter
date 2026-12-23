<script lang="ts">
	import type { BaseProps } from '../types.js';
	import { cn } from '#lib/utils.js';
	type Props = BaseProps;
	let { class: className = undefined, children = undefined, ...restProps }: Props = $props();
</script>

<div
	data-slot="field-title"
	class={cn(
		'flex w-fit items-center gap-2 text-sm leading-snug font-medium group-data-[disabled=true]/field:opacity-50',
		className
	)}
	{...restProps}
>
	{@render children?.()}
</div>
