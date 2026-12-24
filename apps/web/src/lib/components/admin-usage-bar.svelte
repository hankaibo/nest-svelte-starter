<script lang="ts">
	let {
		label,
		used,
		limit,
		usedText,
		limitText
	}: {
		label: string;
		used: number;
		limit: number;
		usedText: string;
		limitText: string;
	} = $props();

	const percent = $derived(
		limit <= 0 ? (used > 0 ? 100 : 0) : Math.min(100, Math.round((used / limit) * 100))
	);
</script>

<div class="flex flex-col gap-1.5">
	<div class="flex items-center justify-between gap-2 text-xs">
		<span class="text-muted-foreground">{label}</span>
		<span class="tabular-nums">{usedText} / {limitText}</span>
	</div>
	<div class="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
		<div
			class="h-full rounded-full {percent >= 90
				? 'bg-destructive'
				: percent >= 70
					? 'bg-amber-500'
					: 'bg-primary'}"
			style="width: {percent}%"
		></div>
	</div>
</div>
