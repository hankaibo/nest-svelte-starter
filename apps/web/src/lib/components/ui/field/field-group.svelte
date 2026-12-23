<script lang="ts">
	import type { BaseProps } from '../types.js';
	import { cn } from '#lib/utils.js';
	type Props = BaseProps;
	let { class: className = undefined, children = undefined, ...restProps }: Props = $props();
</script>

<div
	data-slot="field-group"
	class={cn(
		'group/field-group @container/field-group flex w-full flex-col gap-7 data-[slot=checkbox-group]:gap-3 [&>[data-slot=field-group]]:gap-4',
		className
	)}
	{...restProps}
>
	{@render children?.()}
</div>
