import type { Snippet } from 'svelte';

/**
 * 供 `src/lib/components/ui/**` 下的基础组件使用的通用 props 类型。
 * 这些组件是从 shadcn-svelte（nova 风格）复制并按本项目的 `#lib` 别名调整的，
 * 这里补上最小但安全的类型，避免 `$props()` 解构出的属性退化为 `any`。
 */
export type BaseProps = {
	class?: string;
	children?: Snippet;
	[key: string]: unknown;
};
