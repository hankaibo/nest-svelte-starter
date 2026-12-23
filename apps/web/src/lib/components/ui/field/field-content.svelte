<script lang="ts">
	import type { BaseProps } from '../types.js';
	import { cn } from '#lib/utils.js';
	type Props = BaseProps;
	let { class: className = undefined, children = undefined, ...restProps }: Props = $props();
</script>

<div
	data-slot="field-content"
	class={cn('group/field-content flex flex-1 flex-col gap-1.5 leading-snug', className)}
	{...restProps}
>
	{@render children?.()}
</div>
