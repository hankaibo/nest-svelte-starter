<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import { Avatar as AvatarPrimitive } from 'bits-ui';
	import { cn } from '#lib/utils.js';
	type Props = ComponentProps<typeof AvatarPrimitive.Fallback> & { class?: string };

	let { ref = $bindable(null), class: className = undefined, ...restProps }: Props = $props();
</script>

<AvatarPrimitive.Fallback
	bind:ref
	data-slot="avatar-fallback"
	class={cn('flex size-full items-center justify-center rounded-full bg-muted', className)}
	{...restProps}
/>
