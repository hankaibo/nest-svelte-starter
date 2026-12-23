<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import { DropdownMenu as DropdownMenuPrimitive } from 'bits-ui';
	import { cn } from '#lib/utils.js';
	type Props = ComponentProps<typeof DropdownMenuPrimitive.Separator> & { class?: string };

	let { ref = $bindable(null), class: className = undefined, ...restProps }: Props = $props();
</script>

<DropdownMenuPrimitive.Separator
	bind:ref
	data-slot="dropdown-menu-separator"
	class={cn('-mx-1 my-1 h-px bg-border', className)}
	{...restProps}
/>
