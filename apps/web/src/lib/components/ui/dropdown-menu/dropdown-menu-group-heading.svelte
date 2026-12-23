<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import { DropdownMenu as DropdownMenuPrimitive } from 'bits-ui';
	import { cn } from '#lib/utils.js';

	type Props = ComponentProps<typeof DropdownMenuPrimitive.GroupHeading> & {
		class?: string;
		inset?: boolean;
	};
	let {
		ref = $bindable(null),
		class: className = undefined,
		inset = undefined,
		...restProps
	}: Props = $props();
</script>

<DropdownMenuPrimitive.GroupHeading
	bind:ref
	data-slot="dropdown-menu-group-heading"
	data-inset={inset}
	class={cn('px-2 py-1.5 text-sm font-semibold data-[inset]:pl-8', className)}
	{...restProps}
/>
