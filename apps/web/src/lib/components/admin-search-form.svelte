<script lang="ts">
	import type { Snippet } from 'svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import SearchIcon from '@lucide/svelte/icons/search';
	import XIcon from '@lucide/svelte/icons/x';

	let {
		value = $bindable(''),
		placeholder,
		ariaLabel = '搜索',
		hasActiveFilter = false,
		onSubmit,
		onClear,
		children = undefined
	}: {
		value?: string;
		placeholder: string;
		ariaLabel?: string;
		hasActiveFilter?: boolean;
		onSubmit: () => void;
		onClear?: () => void;
		children?: Snippet;
	} = $props();
</script>

<form
	class="flex flex-wrap items-center gap-2"
	onsubmit={(event) => {
		event.preventDefault();
		onSubmit();
	}}
>
	<div class="relative min-w-48 flex-1">
		<SearchIcon
			class="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
		/>
		<Input bind:value {placeholder} class="pl-8" aria-label={ariaLabel} />
	</div>
	{@render children?.()}
	<Button type="submit" variant="outline">搜索</Button>
	{#if hasActiveFilter && onClear}
		<Button type="button" variant="ghost" size="sm" onclick={onClear}>
			<XIcon class="size-3.5" /> 重置
		</Button>
	{/if}
</form>
