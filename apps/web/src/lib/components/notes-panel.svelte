<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { notesApi } from '#lib/api/notes.js';
	import { errorMessage } from '#lib/api/client.js';
	import type { Note } from '#lib/api/types.js';
	import { formatDate } from '#lib/redirect.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Card from '#lib/components/ui/card/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import { Spinner } from '#lib/components/ui/spinner/index.js';
	import * as Field from '#lib/components/ui/field/index.js';
	import PencilIcon from '@lucide/svelte/icons/pencil';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import SearchIcon from '@lucide/svelte/icons/search';
	import Trash2Icon from '@lucide/svelte/icons/trash-2';
	import XIcon from '@lucide/svelte/icons/x';

	const PAGE_SIZE = 10;

	let notes = $state<Note[]>([]);
	let total = $state(0);
	let pageNumber = $state(1);
	let hasNextPage = $state(false);
	let loading = $state(true);
	let loadError = $state('');

	let searchInput = $state('');
	let activeSearch = $state('');

	let title = $state('');
	let content = $state('');
	let editingId = $state<string | null>(null);
	let saving = $state(false);
	let deletingId = $state<string | null>(null);
	let formError = $state('');

	async function load(targetPage = pageNumber) {
		loading = true;
		loadError = '';
		try {
			const result = await notesApi.list({
				page: targetPage,
				limit: PAGE_SIZE,
				search: activeSearch
			});
			notes = result.data;
			total = result.total;
			pageNumber = result.page;
			hasNextPage = result.hasNextPage;
		} catch (error) {
			loadError = errorMessage(error);
		} finally {
			loading = false;
		}
	}

	function resetForm() {
		editingId = null;
		title = '';
		content = '';
		formError = '';
	}

	async function handleSubmit(event: SubmitEvent) {
		event.preventDefault();
		formError = '';
		if (!title.trim()) {
			formError = '标题不能为空';
			return;
		}
		saving = true;
		const wasEditing = editingId !== null;
		try {
			if (editingId) {
				await notesApi.update(editingId, { title: title.trim(), content });
				toast.success('笔记已更新');
			} else {
				await notesApi.create({ title: title.trim(), content });
				toast.success('笔记已创建（同时写入 outbox 事件）');
			}
			resetForm();
			await load(wasEditing ? pageNumber : 1);
		} catch (error) {
			formError = errorMessage(error);
		} finally {
			saving = false;
		}
	}

	function startEdit(note: Note) {
		editingId = note.id;
		title = note.title;
		content = note.content;
		formError = '';
	}

	async function handleDelete(note: Note) {
		if (!window.confirm(`确定删除「${note.title}」吗？`)) {
			return;
		}
		deletingId = note.id;
		try {
			await notesApi.remove(note.id);
			toast.success('笔记已删除');
			if (editingId === note.id) {
				resetForm();
			}
			const nextPage = notes.length === 1 && pageNumber > 1 ? pageNumber - 1 : pageNumber;
			await load(nextPage);
		} catch (error) {
			toast.error(errorMessage(error));
		} finally {
			deletingId = null;
		}
	}

	function handleSearch(event: SubmitEvent) {
		event.preventDefault();
		activeSearch = searchInput.trim();
		void load(1);
	}

	function clearSearch() {
		searchInput = '';
		activeSearch = '';
		void load(1);
	}

	onMount(() => {
		void load(1);
	});
</script>

<Card.Root>
	<Card.Header>
		<div class="flex flex-wrap items-center justify-between gap-3">
			<div>
				<Card.Title class="text-lg">我的笔记</Card.Title>
				<Card.Description>
					带分页与搜索的示例资源，创建时通过事务性 outbox 发出事件。
				</Card.Description>
			</div>
			<Badge variant="secondary">共 {total} 条</Badge>
		</div>
	</Card.Header>

	<Card.Content class="flex flex-col gap-5">
		<form class="flex gap-2" onsubmit={handleSearch}>
			<div class="relative flex-1">
				<SearchIcon
					class="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
				/>
				<Input class="pl-8" placeholder="搜索标题或内容…" bind:value={searchInput} />
			</div>
			<Button type="submit" variant="secondary">搜索</Button>
			{#if activeSearch}
				<Button type="button" variant="ghost" aria-label="清除搜索" onclick={clearSearch}>
					<XIcon />
				</Button>
			{/if}
		</form>

		<form class="rounded-lg border bg-muted/30 p-4" onsubmit={handleSubmit} novalidate>
			<div class="mb-3 flex items-center justify-between gap-2">
				<p class="text-sm font-medium">{editingId ? '编辑笔记' : '新建笔记'}</p>
				{#if editingId}
					<Button type="button" variant="ghost" size="sm" onclick={resetForm}>
						<XIcon /> 取消编辑
					</Button>
				{/if}
			</div>
			<div class="flex flex-col gap-3">
				<Field.Field data-invalid={Boolean(formError)}>
					<Field.Label for="note-title">标题</Field.Label>
					<Input
						id="note-title"
						placeholder="例如：读完 NestJS batteries-included 的收获"
						bind:value={title}
						maxlength={200}
						required
					/>
				</Field.Field>
				<Field.Field>
					<Field.Label for="note-content">内容</Field.Label>
					<textarea
						id="note-content"
						rows="3"
						class="w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30"
						placeholder="写点什么…"
						bind:value={content}
						maxlength="10000"></textarea>
				</Field.Field>
				{#if formError}
					<p role="alert" class="text-sm text-destructive">{formError}</p>
				{/if}
				<div class="flex justify-end">
					<Button type="submit" disabled={saving}>
						{#if saving}
							<Spinner />
							正在保存…
						{:else}
							<PlusIcon />
							{editingId ? '保存修改' : '创建笔记'}
						{/if}
					</Button>
				</div>
			</div>
		</form>

		{#if loading}
			<div class="flex flex-col gap-3">
				{#each [0, 1, 2] as index (index)}
					<div class="rounded-lg border p-4">
						<Skeleton class="mb-2 h-4 w-2/5" />
						<Skeleton class="h-3 w-4/5" />
					</div>
				{/each}
			</div>
		{:else if loadError}
			<div
				class="flex flex-col items-start gap-3 rounded-lg border border-destructive/40 p-4 text-sm text-destructive"
			>
				<span>{loadError}</span>
				<Button variant="outline" size="sm" onclick={() => load()}>重试</Button>
			</div>
		{:else if notes.length === 0}
			<div class="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
				{activeSearch ? '没有匹配的笔记，换个关键词试试。' : '还没有笔记，在上方创建第一条吧。'}
			</div>
		{:else}
			<ul class="flex flex-col gap-3">
				{#each notes as note (note.id)}
					<li class="rounded-lg border p-4 transition-colors hover:bg-muted/40">
						<div class="flex items-start justify-between gap-3">
							<div class="min-w-0">
								<h3 class="truncate font-medium">{note.title}</h3>
								<p class="mt-0.5 text-xs text-muted-foreground">
									更新于 {formatDate(note.updatedAt)}
								</p>
							</div>
							<div class="flex shrink-0 items-center gap-1">
								<Button
									variant="ghost"
									size="icon-sm"
									aria-label="编辑笔记"
									title="编辑"
									onclick={() => startEdit(note)}
								>
									<PencilIcon />
								</Button>
								<Button
									variant="ghost"
									size="icon-sm"
									aria-label="删除笔记"
									title="删除"
									disabled={deletingId === note.id}
									onclick={() => handleDelete(note)}
								>
									<Trash2Icon />
								</Button>
							</div>
						</div>
						{#if note.content}
							<p class="mt-2 line-clamp-3 text-sm whitespace-pre-wrap text-muted-foreground">
								{note.content}
							</p>
						{/if}
					</li>
				{/each}
			</ul>

			{#if pageNumber > 1 || hasNextPage}
				<div class="flex items-center justify-between text-sm text-muted-foreground">
					<span>第 {pageNumber} 页</span>
					<div class="flex gap-2">
						<Button
							variant="outline"
							size="sm"
							disabled={pageNumber <= 1}
							onclick={() => load(pageNumber - 1)}
						>
							上一页
						</Button>
						<Button
							variant="outline"
							size="sm"
							disabled={!hasNextPage}
							onclick={() => load(pageNumber + 1)}
						>
							下一页
						</Button>
					</div>
				</div>
			{/if}
		{/if}
	</Card.Content>
</Card.Root>
