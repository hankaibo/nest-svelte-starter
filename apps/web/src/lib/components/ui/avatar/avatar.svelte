<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import { Avatar as AvatarPrimitive } from 'bits-ui';
	import { cn } from '#lib/utils.js';

	type Props = ComponentProps<typeof AvatarPrimitive.Root> & {
		class?: string;
		ref?: HTMLElement | null;
	};

	let {
		ref = $bindable(null),
		loadingStatus = $bindable('loading'),
		class: className = undefined,
		...restProps
	}: Props = $props();
</script>

<AvatarPrimitive.Root
	bind:ref
	bind:loadingStatus
	data-slot="avatar"
	class={cn('relative flex size-8 shrink-0 overflow-hidden rounded-full', className)}
	{...restProps}
/>
