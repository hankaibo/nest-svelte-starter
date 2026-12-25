# 通用文件上传与头像管理 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 接通 `@nestjs/storage` 的通用文件上传/公开读取，并以用户头像作为第一个消费者在后台管理页落地。

**Architecture:** 官方 `uploadToDisk` 做字节签名校验、限额和 UUID key 生成，`serveFile` 做公开只读；用户表只存 `avatar_key`，读取时由全局 `Storage` 现算 `avatarUrl`；Web 通过 `apiUpload(FormData)` 上传并更新 rune auth store。

**Tech Stack:** NestJS 12 / `@nestjs/storage` 1.0.0 / Drizzle + PostgreSQL / Zod 共享契约 / SvelteKit 3 + Svelte 5 runes / Vitest + supertest。

**Spec:** `docs/superpowers/specs/2026-12-24-storage-upload-design.md`

## Global Constraints

- Node >= 24，pnpm >= 10；命令在仓库根执行：`pnpm check`、`pnpm lint`、`pnpm test`、`pnpm build`。
- API ESM + `module: NodeNext`，相对导入带 `.js`；路径别名 `@core/*`、`@modules/*`、`@shared/*`。
- Web TS 导入带 `.js`/`.svelte`；Svelte 5 一律 runes；导航用 `resolve()`；Vitest `expect.requireAssertions: true`。
- 错误响应统一 `HttpExceptionFilter` 信封 + 真实 HTTP 状态码（415/413/404/401）；成功直接返回数据，不包 `success`。
- `PUBLIC_API_BASE` 与 `WEB_ORIGINS` 分离；Web 在 `xxx.mypandora.cn`，API 在 `api-xxx.mypandora.cn`（不同源）。
- 存储仅 `local` / `oss`，无 Docker/Redis/付费服务，单实例；不引入新依赖。
- API e2e：`TEST_DATABASE_URL=postgres://<user>@localhost:5432/nest_svelte_starter_test pnpm --filter api test:e2e`。

## Review Focus

| 失效模式 | 期望行为 | 验证测试所在任务 |
|---|---|---|
| helmet 9 默认 `Cross-Origin-Resource-Policy: same-origin` 挡住 Web 跨域 `<img>` | 文件读取响应为 `cross-origin`，其余 API 仍保持严格默认 | Task 2 Step 2（e2e 断言响应头） |
| 客户端伪造 MIME / 上传 SVG 或从 `originalname` 构造路径 | 字节签名不符返回 `415`，存储 key 为 UUID + 扩展名，与原始文件名无关 | Task 2 Step 2（伪装 PNG 的 SVG）、Task 3 Step 5（key 格式与旧文件清理） |
| `FormData` 上传被手动设置 `Content-Type` 破坏 boundary | `apiUpload` 不传 `Content-Type`，由浏览器设置 | Task 4 Step 1（单元测试断言 headers） |
| `local` 模式未配置公开基址导致 `Storage.url()` 抛错 / `avatarUrl` 无效 | 开发默认 `http://localhost:3000/api/v1/files`，生产 `local` 要求 `STORAGE_PUBLIC_BASE_URL`、`oss` 要求 `OSS_CDN_BASE_URL`，返回的 `url` 可 GET | Task 1 Step 2 + Task 2 Step 5 |
| 头像替换/删除留下孤立文件或删除失败破坏 DB 状态 | 替换/删除后旧 key `GET` 返回 `404`，`/auth/me` 与管理员列表的 `avatarKey`/`avatarUrl` 同步更新；文件删除失败仅记日志 | Task 3 Step 5 |

---

### Task 1: 契约、数据库与公开 URL 配置

**Files:**
- Create: `packages/contracts/src/storage.ts`
- Modify: `packages/contracts/src/index.ts`
- Modify: `packages/contracts/src/auth.ts` (`authUserSchema`)
- Modify: `apps/api/src/core/database/schema/users.ts`
- Create: `apps/api/drizzle/0001_*.sql`（由 `pnpm db:generate` 生成）
- Modify: `apps/api/src/core/config/app.config.ts`
- Modify: `apps/api/src/core/storage/storage.module.ts`
- Modify: `.env.example`, `README.md`
- Test: `apps/api/src/core/config/app.config.spec.ts`, `apps/api/src/shared/contracts-runtime.spec.ts`

**Interfaces:**
- Produces: `uploadedFileSchema` / `UploadedFile = { key: string; url: string; contentType: string; size: number }`；`authUserSchema` 新增 `avatarKey: string | null`、`avatarUrl: string | null`；`users.avatarKey: varchar(255) | null`；`app.storage.publicBaseUrl: string | null`（`local` 开发默认 `http://localhost:${port}/${apiPrefix}/v1/files`）。

- [ ] **Step 1: 写失败测试**

在 `app.config.spec.ts` 增加：
- `validateEnv({ ...baseEnv(), NODE_ENV: 'production', STORAGE_DRIVER: 'local' })` 抛 `/STORAGE_PUBLIC_BASE_URL/`；
- `validateEnv({ ...baseEnv(), NODE_ENV: 'production', STORAGE_DRIVER: 'oss' })` 抛 `/OSS_CDN_BASE_URL/`（补齐其他 OSS 必填项）；
- `loadAppConfig()` 在开发态默认 `storage.publicBaseUrl === 'http://localhost:3000/api/v1/files'`，配置 `STORAGE_PUBLIC_BASE_URL=https://api-xxx.mypandora.cn/api/v1/files/` 后去掉尾部斜杠。

在 `contracts-runtime.spec.ts` 增加：`uploadedFileSchema.safeParse` 接受 `{ key, url, contentType, size }` 并拒绝缺字段；`authUserSchema` 解析结果含 `avatarKey` 与 `avatarUrl`。

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm check && pnpm --filter api test`
Expected: 新增断言失败（`publicBaseUrl` 为 `null` / 契约无该字段）。

- [ ] **Step 3: 实现契约、配置与迁移**

- 新建 `packages/contracts/src/storage.ts` 导出 `uploadedFileSchema` 与 `UploadedFile` 类型，并在 `index.ts` 导出。
- `authUserSchema` 加 `avatarKey: z.string().nullable()`、`avatarUrl: z.string().nullable()`。
- `users.ts` 加 `avatarKey: varchar('avatar_key', { length: 255 })`；运行 `pnpm db:generate`，检查生成的 `apps/api/drizzle/0001_*.sql` 只包含 `ALTER TABLE "users" ADD COLUMN "avatar_key" varchar(255);`，再执行 `pnpm db:migrate`。
- `app.config.ts`：`validateEnv` 在生产态按 `STORAGE_DRIVER` 要求公开基址；`loadAppConfig()` 的 `storage.publicBaseUrl` 为显式配置或开发默认 `http://localhost:${port}/${apiPrefix}/v1/files`。
- `storage.module.ts`：`LocalDisk` 的 `publicUrl` 使用 `storage.publicBaseUrl ?? undefined`；`S3Disk` 保持 `OSS_CDN_BASE_URL`。
- 更新 `.env.example` 的 `STORAGE_PUBLIC_BASE_URL` 注释及 `README.md` 存储说明。

- [ ] **Step 4: 运行测试确认通过**

Run: `pnpm check && pnpm lint && pnpm test`
Expected: 新增断言全部通过，现有测试不回归。

- [ ] **Step 5: 提交**

```bash
git add packages/contracts apps/api/src/core apps/api/drizzle .env.example README.md
git commit -m "feat(storage): add avatar key, public URL config and upload contracts"
```

---

### Task 2: 通用文件上传与公开读取 API

**Files:**
- Create: `apps/api/src/modules/files/constants.ts`
- Create: `apps/api/src/modules/files/files.service.ts`
- Create: `apps/api/src/modules/files/files.controller.ts`
- Create: `apps/api/src/modules/files/files.module.ts`
- Create: `apps/api/src/modules/files/files.service.spec.ts`
- Modify: `apps/api/src/app.module.ts`
- Modify: `apps/api/test/setup-env.ts`, `apps/api/test/app.e2e-spec.ts`

**Interfaces:**
- Consumes: `app.storage.publicBaseUrl`（Task 1）、`Storage`（全局）、`AccountPolicy`、`uploadedFileSchema`。
- Produces: `FILES_ALLOWED_CONTENT_TYPES: string[]`、`AVATAR_ALLOWED_CONTENT_TYPES: string[]`（仅图片子集）、`FILES_MAX_SIZE = 5 * 1024 * 1024`、`AVATAR_MAX_SIZE = 2 * 1024 * 1024`；`FilesService.publicUrl(key: string): string`、`FilesService.removeKey(key: string): Promise<void>`；`POST /api/v1/files` 返回 `UploadedFile`；`GET /api/v1/files/:key` 返回文件流。

- [ ] **Step 1: 写失败测试**

- `files.service.spec.ts`：用 `InMemoryDisk`（`publicUrl: 'https://api-xxx.mypandora.cn/api/v1/files'`）测试 `publicUrl('abc.png')` 返回完整 URL，`removeKey` 对不存在的 key 不抛错，对存在的 key 删除后 `exists()` 为 `false`。
- 在 `app.e2e-spec.ts` 增加 `describe('files', ...)`：
  - 未登录 `POST /api/v1/files` 返回 `401`；
  - 登录用户上传 1x1 PNG 字节返回 `201`，body 为 `{ key, url, contentType: 'image/png', size }`，`key` 匹配 `/^[0-9a-f-]+\.png$/`，`url` 以 `/api/v1/files/` 结尾并等于 `key`；
  - `GET` 该 `url` 的路径部分返回 `200`、`content-type: image/png`、`x-content-type-options: nosniff`、`cross-origin-resource-policy: cross-origin`、`cache-control` 含 `immutable`；
  - 上传 `<svg xmlns="http://www.w3.org/2000/svg"/>` 但声明 `image/png` 返回 `415`；
  - 上传超过 `FILES_MAX_SIZE` 的 body 返回 `413`；
  - `GET /api/v1/files/does-not-exist.png` 返回 `404`。

- [ ] **Step 2: 运行测试确认失败**

Run: `TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/nest_svelte_starter_test pnpm --filter api test:e2e`
Expected: 新增 files 用例失败（路由/模块不存在）。

- [ ] **Step 3: 实现 `FilesModule`**

- `constants.ts`：`FILES_ALLOWED_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/heic', 'application/pdf']`，`AVATAR_ALLOWED_CONTENT_TYPES = FILES_ALLOWED_CONTENT_TYPES.filter((t) => t.startsWith('image/'))`，`FILES_MAX_SIZE`、`AVATAR_MAX_SIZE`。
- `files.service.ts`：注入 `Storage`，`publicUrl(key)` 委托 `this.storage.disk().url(key)`；`removeKey(key)` 调 `disk().delete(key)` 并 catch 记录 `Logger.warn`（best-effort）。
- `files.controller.ts`：
  - `@Controller('files')`，`@ApiTags('files')`。
  - `@Public()` `@Get(':key')`：`serveFile(this.storage.disk(), key, { req, res, disposition: 'inline', cacheControl: 'public, max-age=31536000, immutable' })`，在调用前 `res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')`；`key` 用 `@Param('key')` 单段字符串。
  - `@Can(AccountPolicy, 'signedIn')` `@Post()`：`@UseInterceptors(FileInterceptor('file', { storage: uploadToDisk({ contentTypes: FILES_ALLOWED_CONTENT_TYPES }), limits: { fileSize: FILES_MAX_SIZE } }))`，`@UploadedFile() file: StoredUpload`，缺失文件抛 `BadRequestException('file is required')`，返回 `{ key: file.key, url: this.filesService.publicUrl(file.key), contentType: file.contentType, size: file.size }`。
- `files.module.ts`：`controllers: [FilesController]`，`providers: [FilesService, AccountPolicy]`，`exports: [FilesService]`；在 `AppModule` 的 `imports` 末尾加入 `FilesModule`。
- `test/setup-env.ts`：设置 `process.env.STORAGE_LOCAL_DIR = mkdtempSync(join(tmpdir(), 'starter-uploads-'))`；`app.e2e-spec.ts` 的 `afterAll` 用 `rmSync(process.env.STORAGE_LOCAL_DIR, { recursive: true, force: true })` 清理临时目录。

- [ ] **Step 4: 运行测试确认通过**

Run: `TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/nest_svelte_starter_test pnpm --filter api test:e2e`
Expected: files 全部通过，原有 e2e 不回归。

- [ ] **Step 5: 提交**

```bash
git add apps/api/src/modules/files apps/api/src/app.module.ts apps/api/test
git commit -m "feat(files): add generic upload and public file serving"
```

---

### Task 3: 头像接口与用户头像字段

**Files:**
- Modify: `apps/api/src/modules/users/user.types.ts`
- Modify: `apps/api/src/modules/users/users.repository.ts`
- Create: `apps/api/src/modules/users/users.controller.ts`
- Modify: `apps/api/src/modules/users/users.module.ts`
- Modify: `apps/api/test/app.e2e-spec.ts`

**Interfaces:**
- Consumes: `FilesService.removeKey(key)`、`AVATAR_MAX_SIZE`、`FILES_ALLOWED_CONTENT_TYPES`（图片子集）；`AuthUser`/`AdminUserRecord` 扩展 `avatarKey`、`avatarUrl`。
- Produces: `UsersRepository.updateAvatarKey(userId: string, key: string | null): Promise<AuthUser | null>`；`POST /api/v1/users/me/avatar`、`DELETE /api/v1/users/me/avatar` 返回更新后的 `AuthUser`。

- [ ] **Step 1: 写失败测试**

在 `app.e2e-spec.ts` 增加 `describe('avatar', ...)`：
- 登录后 `POST /api/v1/users/me/avatar` 上传合法 PNG 返回 `200` + `AuthUser`，`avatarKey` 匹配 UUID `.png`、`avatarUrl` 以该 key 结尾；`GET /api/v1/auth/me` 与 `GET /api/v1/admin/users`（管理员）返回同样字段（管理员列表需先把该用户提升为 admin 再断言，或断言列表里对应用户的字段）。
- 上传第二张合法图片后，旧 `avatarKey` 对应的 `GET /api/v1/files/:key` 返回 `404`，新 key 可读取。
- `DELETE /api/v1/users/me/avatar` 后 `avatarKey`/`avatarUrl` 均为 `null`，最后一张图片 `404`。
- 上传伪装 PNG 的 SVG 返回 `415`，且 `avatarKey` 不变；未登录上传返回 `401`。

- [ ] **Step 2: 运行测试确认失败**

Run: `TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/nest_svelte_starter_test pnpm --filter api test:e2e`
Expected: 新增 avatar 用例失败（接口/字段不存在）。

- [ ] **Step 3: 扩展 `UsersRepository`**

`user.types.ts`：`AuthUser` 与 `AdminUserRecord` 增加 `avatarKey: string | null`、`avatarUrl: string | null`。
`users.repository.ts`：构造注入全局 `Storage`；`toAuthUser` 改为映射 `avatarKey: row.avatarKey ?? null`、`avatarUrl: row.avatarKey ? storage.disk().url(row.avatarKey) : null`（将 `Storage` 作为参数传入 `toAuthUser`）；新增 `updateAvatarKey(userId, key)` 更新 `avatarKey` + `updatedAt` 并返回 `AuthUser | null`。

- [ ] **Step 4: 实现 `UsersController` 并接入模块**

- 新建 `users.controller.ts`：`@ApiTags('users')` `@ApiCookieAuth()` `@Can(AccountPolicy, 'signedIn')` `@Controller('users')`。
  - `@Post('me/avatar')`：`FileInterceptor('file', { storage: uploadToDisk({ contentTypes: AVATAR_ALLOWED_CONTENT_TYPES }), limits: { fileSize: AVATAR_MAX_SIZE } })`；从 `@CurrentUser('id')` 取 userId，读旧 `avatarKey`，调 `updateAvatarKey(userId, file.key)`；DB 成功则 `await filesService.removeKey(oldKey)`（仅当 oldKey 存在且不同），失败则先 `await filesService.removeKey(file.key)` 再抛 `BadRequestException('Account no longer exists')`。
  - `@Delete('me/avatar')`：读旧 key → `updateAvatarKey(userId, null)` → best-effort `removeKey(oldKey)`，返回更新后的 `AuthUser`。
- `users.module.ts`：`imports: [FilesModule]`，`controllers: [UsersController]`，`providers: [UsersRepository, AccountPolicy]`，`exports: [UsersRepository]`（注意 `AuthModule` 已 `imports: [UsersModule]`，不要反向 import `AuthModule`）。

- [ ] **Step 5: 运行测试确认通过**

Run: `pnpm check && pnpm lint && pnpm test && TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/nest_svelte_starter_test pnpm --filter api test:e2e`
Expected: avatar 全部通过，包括旧文件清理断言；现有测试不回归。

- [ ] **Step 6: 提交**

```bash
git add apps/api/src/modules/users apps/api/test/app.e2e-spec.ts
git commit -m "feat(users): support avatar upload and removal"
```

---

### Task 4: Web 上传封装与后台头像 UI

**Files:**
- Modify: `apps/web/src/lib/api/client.ts`
- Modify: `apps/web/src/lib/api/auth.ts`
- Modify: `apps/web/src/lib/components/account-panel.svelte`
- Modify: `apps/web/src/lib/components/header.svelte`
- Modify: `apps/web/src/lib/components/admin-users-panel.svelte`
- Test: `apps/web/src/lib/api/client.spec.ts`, `apps/web/src/lib/api/admin.spec.ts`（或新增 `apps/web/src/lib/api/auth.spec.ts`）

**Interfaces:**
- Consumes: `AuthUser.avatarKey` / `avatarUrl`（Task 1）、`POST /api/v1/users/me/avatar`、`DELETE /api/v1/users/me/avatar`（Task 3）。
- Produces: `apiUpload<T>(path: string, body: FormData, options?: { signal?: AbortSignal }): Promise<T>`；`authApi.uploadAvatar(file: File)`、`authApi.removeAvatar()`。

- [ ] **Step 1: 写失败测试**

在 `client.spec.ts` 新增 `describe('apiUpload()')`：
- 传入 `FormData` 时 `fetch` 收到该 body、`method: 'POST'`、`credentials: 'include'`，且 `headers` 中**不包含** `Content-Type`；
- 后端返回 `415` 信封时抛 `ApiError(415)`，`errorMessage` 为后端 message。
新增 `apps/web/src/lib/api/auth.spec.ts`：`authApi.uploadAvatar(file)` 构造 `fieldname = 'file'` 的 `FormData` 并 POST `/auth/me/avatar`；`authApi.removeAvatar()` 调 DELETE `/auth/me/avatar`。

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm --filter web test`
Expected: `apiUpload` / `authApi.uploadAvatar` 未导出而失败。

- [ ] **Step 3: 实现 Web API 封装**

- `client.ts`：`RequestOptions` 增加可选 `body?: unknown | FormData` 的判断或新增 `apiUpload`：调用 `fetch(\`${API_BASE}${path}\`, { method: 'POST', credentials: 'include', body, signal })`（不设 `Content-Type`），复用 `parseApiResponse<T>(response)` 和网络失败兜底。
- `auth.ts`：新增 `uploadAvatar(file: File)`（`FormData.append('file', file)`、`apiUpload<AuthUser>('/users/me/avatar', form)`）与 `removeAvatar()`（`api<AuthUser>('/users/me/avatar', { method: 'DELETE' })`）。

- [ ] **Step 4: 实现头像 UI**

- `account-panel.svelte`：在「个人资料」卡片内容顶部加一行：`<Avatar.Root class="size-14">` 内有 `avatarUrl` 时 `<Avatar.Image src={auth.user.avatarUrl} alt="头像" />` + `<Avatar.Fallback>` 首字母；旁边是 `<Input type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif">`（隐藏 input + 按钮触发）与「上传头像」「移除头像」按钮。`uploadAvatar` 成功后 `auth.setUser(user)` + `toast.success`；失败 `toast.error(errorMessage(error))`；选择文件超过 2 MiB 时直接 `toast.error('图片不能超过 2 MB')` 不发请求。
- `header.svelte`：`Avatar.Root` 内在 `auth.user?.avatarUrl` 存在时加 `<Avatar.Image src={auth.user.avatarUrl} alt="头像" />`，保留 `Avatar.Fallback`。
- `admin-users-panel.svelte`：用户列加小头像（`<Avatar.Root class="size-8">`，有 `avatarUrl` 显示 `Avatar.Image`，否则显示 `user.displayName || user.email` 首字母），与姓名/邮箱并排。

- [ ] **Step 5: 全量验证**

Run: `pnpm check && pnpm lint && pnpm test && pnpm build`
Expected: 全部通过；Web 52+ 用例、API 31+ 用例通过。

- [ ] **Step 6: 提交**

```bash
git add apps/web
git commit -m "feat(web): add avatar upload and display in admin UI"
```
