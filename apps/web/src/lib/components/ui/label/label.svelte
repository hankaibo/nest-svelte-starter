<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import { Label as LabelPrimitive } from 'bits-ui';
	import { cn } from '#lib/utils.js';
	type Props = ComponentProps<typeof LabelPrimitive.Root> & { class?: string };

	let { ref = $bindable(null), class: className = undefined, ...restProps }: Props = $props();
</script>

<LabelPrimitive.Root
	bind:ref
	data-slot="label"
	class={cn(
		'flex items-center gap-2 text-sm leading-none font-medium select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50',
		className
	)}
	{...restProps}
/>
