<script lang="ts">
	import type { BaseProps } from '../types.js';
	import { cn } from '#lib/utils.js';
	type Props = BaseProps;
	let { class: className = undefined, children = undefined, ...restProps }: Props = $props();
</script>

<p
	data-slot="field-description"
	class={cn(
		'text-sm leading-normal font-normal text-muted-foreground group-has-[[data-orientation=horizontal]]/field:text-balance',
		'last:mt-0 nth-last-2:-mt-1 [[data-variant=legend]+&]:-mt-1.5',
		'[&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary',
		className
	)}
	{...restProps}
>
	{@render children?.()}
</p>
