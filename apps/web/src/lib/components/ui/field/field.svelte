<script module lang="ts">
	import { tv } from 'tailwind-variants';

	const fieldVariants = tv({
		base: 'group/field data-[invalid=true]:text-destructive flex w-full gap-3',
		variants: {
			orientation: {
				vertical: 'flex-col [&>*]:w-full [&>.sr-only]:w-auto',
				horizontal: [
					'flex-row items-center',
					'[&>[data-slot=field-label]]:flex-auto',
					'has-[>[data-slot=field-content]]:[&>[role=checkbox],[role=radio]]:mt-px has-[>[data-slot=field-content]]:items-start'
				],
				responsive: [
					'@md/field-group:flex-row @md/field-group:items-center @md/field-group:[&>*]:w-auto flex-col [&>*]:w-full [&>.sr-only]:w-auto',
					'@md/field-group:[&>[data-slot=field-label]]:flex-auto',
					'@md/field-group:has-[>[data-slot=field-content]]:items-start @md/field-group:has-[>[data-slot=field-content]]:[&>[role=checkbox],[role=radio]]:mt-px'
				]
			}
		},
		defaultVariants: {
			orientation: 'vertical'
		}
	});
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { VariantProps } from 'tailwind-variants';
	import { cn } from '#lib/utils.js';

	type Props = VariantProps<typeof fieldVariants> & {
		class?: string;
		children?: Snippet;
		[key: string]: unknown;
	};

	let {
		class: className = undefined,
		orientation = 'vertical',
		children = undefined,
		...restProps
	}: Props = $props();
</script>

<div
	role="group"
	data-slot="field"
	data-orientation={orientation}
	class={cn(fieldVariants({ orientation }), className)}
	{...restProps}
>
	{@render children?.()}
</div>
