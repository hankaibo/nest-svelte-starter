# Web Error Handling Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the SvelteKit web app a unified error boundary and reusable mapping from the backend `ApiError` envelope to `load`, `actions`, and `+server` failure conventions.

**Architecture:** Extract the existing browser `api()` error parsing into a shared `parseApiResponse`, add an SSR `serverApi(event, ...)` built on SvelteKit's `event.fetch`, then add three focused mapping helpers (`toLoadError`, `toActionFailure`, `toJsonError`) plus `+error.svelte` and `handleError` hooks. Existing client-side forms remain untouched and superforms-compatible.

**Tech Stack:** SvelteKit 3.6 / Svelte 5 runes / TypeScript 6 / Vitest 5 / Zod 4.

**Spec:** `docs/superpowers/specs/2026-12-24-web-error-handling-design.md`

## Global Constraints

- Relative imports use `.js` / `.svelte` extensions; `#lib/*` maps to `./src/lib/*`; Svelte 5 runes only.
- API error envelope from backend: `{ statusCode, message, errors?, path, timestamp }`; validation errors are `422` with `errors: Record<string, string>`.
- `ApiError` in `apps/web/src/lib/api/client.ts` keeps `{ status, message, errors?: Record<string, string> }`; `status === 0` means network failure.
- Do not install `sveltekit-superforms`, do not change backend error responses, do not migrate existing forms.
- Vitest has `expect.requireAssertions: true`; avoid unawaited async mocks (return `Promise.resolve(...)`).

## Review Focus

- Cross-origin `PUBLIC_API_BASE` SSR calls dropping cookies or Origin (CSRF) → `server.spec.ts` asserts Cookie and Origin forwarding when `API_BASE` is absolute.
- `ApiError.status === 0` (network failure) producing an invalid SvelteKit `error()` status → `sveltekit-errors.spec.ts` asserts `502` for `toLoadError` and `toJsonError`, and preserved friendly message.
- Non-`ApiError` exceptions leaking stack/message in `+server` or form actions → `sveltekit-errors.spec.ts` asserts generic `500` body for `toJsonError` and a 500 `HttpError` for `toActionFailure`.
- `load` / `+server` non-JSON error responses (e.g. Cloudflare 502 HTML) → `client.spec.ts` asserts fallback `ApiError` with response status and generic message.
- `handleError` echoing internal error details to users → `hooks.server.ts` / `hooks.client.ts` return only `App.Error` message while logging full error on server.

---

### Task 1: Shared response error parsing

**Files:**
- Modify: `apps/web/src/lib/api/client.ts`
- Test: `apps/web/src/lib/api/client.spec.ts`

**Interfaces:**
- Consumes: existing `ApiError`, `errorMessage` in `client.ts`.
- Produces: `export async function parseApiResponse<T>(response: Response): Promise<T>` — handles `204` → `undefined`, parses JSON, throws `ApiError(status, message, errors)` on `!response.ok`, with non-JSON fallback `请求失败（${status}）`. `api()` delegates to it.

- [ ] **Step 1: Write failing tests** in `client.spec.ts` for `parseApiResponse`: 204 returns undefined; 422 envelope throws `ApiError` with `errors`; array `message` joined; non-JSON 502 throws `ApiError` with status 502; 200 returns parsed payload.
- [ ] **Step 2: Run `pnpm --filter web test` and confirm the new tests fail** on missing `parseApiResponse`.
- [ ] **Step 3: Extract `parseApiResponse` from `api()` in `client.ts`** and keep `api()` catching only fetch rejection (AbortError passthrough, otherwise `ApiError(..., 0)`).
- [ ] **Step 4: Run `pnpm --filter web test` and confirm all tests pass.**
- [ ] **Step 5: Commit** `apps/web/src/lib/api/client.ts` and `apps/web/src/lib/api/client.spec.ts` with message `refactor(web): share API response parsing`.

### Task 2: SSR API client on `event.fetch`

**Files:**
- Create: `apps/web/src/lib/api/server.ts`
- Test: `apps/web/src/lib/api/server.spec.ts`

**Interfaces:**
- Consumes: `API_BASE`, `parseApiResponse`, `ApiError` from `./client.js`; `RequestEvent` from `@sveltejs/kit`.
- Produces:
  - `export interface ServerApiOptions { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: unknown; headers?: HeadersInit; }`
  - `export function serverApi<T>(event: RequestEvent, path: string, options?: ServerApiOptions): Promise<T>`
  - When `API_BASE` is an absolute http(s) URL, forwards `cookie` from `event.request.headers` and sets `origin: event.url.origin` on non-GET requests; for same-origin `/api/v1` relies on `event.fetch` plus `credentials: 'include'`. Throws `ApiError` from `parseApiResponse`; fetch rejection becomes `ApiError(..., 0)` (AbortError passthrough).

- [ ] **Step 1: Write failing tests** in `server.spec.ts` with a minimal mock `event` (`url`, `request.headers`, `fetch`): same-origin GET calls `event.fetch('/api/v1/health', ...)`; absolute `API_BASE` on PATCH forwards Cookie and Origin; 422 response throws `ApiError` with field errors; 204 returns undefined.
- [ ] **Step 2: Run `pnpm --filter web test` and confirm the new tests fail** on missing `serverApi`.
- [ ] **Step 3: Implement `serverApi`** in `server.ts` delegating response handling to `parseApiResponse`.
- [ ] **Step 4: Run `pnpm --filter web test` and confirm all tests pass.**
- [ ] **Step 5: Commit** with message `feat(web): add SSR API client`.

### Task 3: SvelteKit error mapping helpers

**Files:**
- Create: `apps/web/src/lib/api/sveltekit-errors.ts`
- Test: `apps/web/src/lib/api/sveltekit-errors.spec.ts`

**Interfaces:**
- Consumes: `ApiError`, `errorMessage` from `./client.js`; `error`, `fail`, `isHttpError`, `json`, `isActionFailure` from `@sveltejs/kit`.
- Produces:
  - `export type ApiFailure = { message: string; errors?: Record<string, string> };`
  - `export function toLoadError(cause: unknown): never` → `error(status, message)` where `ApiError.status` in 400–499 is preserved, `status === 0` becomes `502`, other causes become `500` with generic message.
  - `export function toActionFailure(cause: unknown): ActionFailure<ApiFailure>` → `ApiError` becomes `fail(status, { message, errors? })`; non-`ApiError` calls `toLoadError(cause)`.
  - `export function toJsonError(cause: unknown): Response` → `json({ statusCode, message, errors? }, { status })` matching the backend envelope; `status === 0` → `502`; non-`ApiError` → `500` `{ statusCode: 500, message: 'Internal server error' }`.

- [ ] **Step 1: Write failing tests** in `sveltekit-errors.spec.ts`: `toLoadError` preserves 422 + message via `isHttpError`; `status=0` becomes 502; unknown error becomes 500 with generic message; `toActionFailure` returns `isActionFailure` with `{ message, errors }` for 422; `toJsonError` returns 401/422 JSON with `statusCode` and `errors`, 502 for status=0, 500 generic for unknown error.
- [ ] **Step 2: Run `pnpm --filter web test` and confirm the new tests fail** on missing helpers.
- [ ] **Step 3: Implement the three helpers** in `sveltekit-errors.ts`.
- [ ] **Step 4: Run `pnpm --filter web test` and confirm all tests pass.**
- [ ] **Step 5: Commit** with message `feat(web): map ApiError to SvelteKit failure helpers`.

### Task 4: Error page and handleError hooks

**Files:**
- Create: `apps/web/src/routes/+error.svelte`
- Create: `apps/web/src/hooks.client.ts`
- Modify: `apps/web/src/app.d.ts`
- Modify: `apps/web/src/hooks.server.ts`

**Interfaces:**
- Consumes: `$app/state` `page` in `+error.svelte`; `HandleClientError` / `HandleServerError` types from `@sveltejs/kit/hooks` (or `@sveltejs/kit` per installed types); `isHttpError` from `@sveltejs/kit`.
- Produces: `App.Error = { message: string }`; `handleError` in both hooks returns `{ message }` (server preserves `HttpError.body.message`, otherwise logs and returns `'服务器开小差了，请稍后再试'`; client logs and returns `'页面加载失败，请稍后再试'`).

- [ ] **Step 1: Write `+error.svelte`** showing `$page.status`, `$page.error.message`, a home link, using existing `Card` / `Button` components and runes (no stack trace).
- [ ] **Step 2: Add `App.Error`** to `app.d.ts` and `handleError` to `hooks.server.ts` (log unexpected errors; preserve expected HttpError messages; hide internals).
- [ ] **Step 3: Add `hooks.client.ts`** with `handleError` returning a generic message.
- [ ] **Step 4: Run `pnpm check && pnpm lint && pnpm test && pnpm build` and confirm all pass.**
- [ ] **Step 5: Commit** with message `feat(web): add error page and handleError hooks`.
