<script lang="ts">
	import type { BaseProps } from '../types.js';
	import { cn } from '#lib/utils.js';
	type Props = BaseProps;
	let { class: className = undefined, children = undefined, ...restProps }: Props = $props();
</script>

<fieldset
	data-slot="field-set"
	class={cn(
		'flex flex-col gap-6',
		'has-[>[data-slot=checkbox-group]]:gap-3 has-[>[data-slot=radio-group]]:gap-3',
		className
	)}
	{...restProps}
>
	{@render children?.()}
</fieldset>
