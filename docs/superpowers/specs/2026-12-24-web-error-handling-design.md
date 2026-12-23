# Web 异常统一处理（方案 1：异常底座）

日期：2026-12-24

## 背景与目标

后端已有 `HttpExceptionFilter` 统一错误信封 `{ statusCode, message, errors?, path, timestamp }`；Web 端目前只有客户端 `apps/web/src/lib/api/client.ts` 把错误转成 `ApiError`，各组件自行 `catch + toast`，且缺少 `+error.svelte`、`handleError`、服务端调用 API 的统一方式。

目标：建立一套适配 SvelteKit 3 的异常底座，让 `load` / `actions` / `+server` 三处都能以统一方式处理后端 `ApiError`，并给出一致的页面/JSON 错误展示；与后续 superforms + zod 兼容。

## 非目标

- 不迁移现有认证表单到 superforms / form actions，不安装 `sveltekit-superforms`。
- 不改后端错误信封或 HTTP 状态码约定。
- 不做 SSR 鉴权改造（`+layout.server.ts` / `event.locals`）。

## 方案对比

1. **统一异常底座（选定）**：加 `+error.svelte`、`hooks.client.ts` / `hooks.server.ts` 的 `handleError`、`serverApi(event, ...)` 与三类错误映射函数；现有客户端表单不动。改动小、立刻统一，且为 superforms 预留 `fail()` 桥接。
2. 全面迁移表单到 superforms + zod + form actions：涉及 6~7 个认证页与 SSR Cookie 转发，范围过大，本轮不做。
3. 只加 `+error.svelte` + 文档：无法消除服务端 `ApiError` → `error()`/`fail()`/`json()` 的重复映射。

## 设计细节

### 1. 共享错误解析（复用现有 `ApiError`）

- `apps/web/src/lib/api/client.ts`：保留浏览器 `api<T>()` 的行为与导出；把响应错误解析（含 `message` 字符串/数组、`errors`、非 JSON 兜底、网络失败 `status=0`）抽成可复用函数 `parseApiResponse<T>(response)`，供浏览器与服务端共用，避免两套解析漂移。
- `apps/web/src/lib/api/server.ts`：新增 `serverApi(event, path, options)`，基于 SvelteKit `event.fetch`：
  - 默认走同源 `/api/v1`（与 dev Vite 代理 / Node 同源网关一致）；显式配置跨源 `PUBLIC_API_BASE` 时透传 `cookie` 与 `origin`（满足 CSRF 与 Cookie 会话）。
  - 返回类型与 `api()` 一致，错误同样抛 `ApiError`。
  - 说明：当前页面仍用客户端 `api()`；`serverApi` 供新增 `load` / `actions` / `+server` 使用。

### 2. 三类场景映射（`apps/web/src/lib/api/sveltekit-errors.ts`）

统一 `ApiFailure = { message: string; errors?: Record<string, string> }`，由 `errorMessage()` 生成文案。

- `toLoadError(cause: unknown): never`：调用 `error(status, message)`；`ApiError.status` 仅接受 400–499，网络失败（0）或其他异常归一为 `500` / `502`（网络层不可用）并保留友好文案。用于 `+page.server.ts` / `+layout.server.ts` 的 `load`。
- `toActionFailure(cause: unknown)`：`ApiError` → `fail(status, failure)`（保留字段级 `errors`，供表单当前页展示，后续 superforms 可直接把 `errors` 转成 `setError`）；非 `ApiError` 不吞掉，交由 `error(500, ...)` 走 `+error.svelte`，避免泄露内部细节。
- `toJsonError(cause: unknown): Response`：`json({ statusCode, message, errors? }, { status })`，与后端错误信封对齐，用于 `+server.ts`；非 `ApiError` 返回 500 通用文案，不泄露堆栈。

### 3. 页面与 hooks

- `apps/web/src/routes/+error.svelte`：使用现有 Card/Button 展示 `$page.status` + `$page.error.message`，提供返回首页链接；不展示堆栈。
- `apps/web/src/app.d.ts`：声明 `App.Error = { message: string }`（SvelteKit 3 的 `error()` 支持对象形式）。
- `apps/web/src/hooks.server.ts`：增加 `export const handleError`：记录服务端错误日志；返回 `{ message }`（`HttpError` 保留其 `body.message`，未知错误返回通用文案）。
- `apps/web/src/hooks.client.ts`（新增）：`handleError` 记录客户端导航错误并返回通用 `{ message }`。

### 4. 验证

- `apps/web/src/lib/api/sveltekit-errors.spec.ts`：覆盖 `ApiError`（422 带字段错误、401/403/404）、网络失败 status=0、未知异常在三种映射下的状态与结构。
- `apps/web/src/lib/api/server.spec.ts`：用 mock `event.fetch` 覆盖同源/跨源 Cookie/Origin 透传、204、错误信封解析。
- 全量回归：`pnpm check && pnpm lint && pnpm test && pnpm build`。
