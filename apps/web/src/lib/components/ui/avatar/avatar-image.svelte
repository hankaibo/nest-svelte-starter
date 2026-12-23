<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import { Avatar as AvatarPrimitive } from 'bits-ui';
	import { cn } from '#lib/utils.js';
	type Props = ComponentProps<typeof AvatarPrimitive.Image> & { class?: string };

	let { ref = $bindable(null), class: className = undefined, ...restProps }: Props = $props();
</script>

<AvatarPrimitive.Image
	bind:ref
	data-slot="avatar-image"
	class={cn('aspect-square size-full', className)}
	{...restProps}
/>
