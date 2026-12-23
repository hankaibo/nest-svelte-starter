<script lang="ts">
	let { class: className = '' }: { class?: string } = $props();
</script>

<span
	class="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm {className}"
	aria-hidden="true"
>
	<svg viewBox="0 0 24 24" fill="none" class="size-5">
		<path
			d="M6 17V7l12 10V7"
			stroke="currentColor"
			stroke-width="2.4"
			stroke-linecap="round"
			stroke-linejoin="round"
		/>
	</svg>
</span>
