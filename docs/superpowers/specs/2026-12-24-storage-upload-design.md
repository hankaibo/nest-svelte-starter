# 通用文件上传与头像管理（存储能力落地后台）

日期：2026-12-24

## 背景与目标

`@nestjs/storage` 已经在 `apps/api/src/core/storage/storage.module.ts` 配好 `LocalDisk` / `S3Disk`（`local` / `oss`），但尚无任何业务调用：没有上传接口、没有公开读取出口、`users` 表没有头像字段、`STORAGE_PUBLIC_BASE_URL` 默认为空（`LocalDisk.url()` 会抛错）。

目标：把存储能力以**通用文件上传**的形式接进后端，并以**用户头像**作为第一个消费者在后台管理页落地，供单人运维使用；以后 iOS 业务模块要传图片/附件时直接复用上传与读取链路，不用重写校验和 key 生成。

## 方案对比

1. **通用上传 + 头像消费（选定）**：`POST /api/v1/files` 统一做 magic-bytes 校验、大小限制与 key 生成；头像接口只是把上传后的 `key` 写入 `users.avatar_key`，删除旧文件。多一层薄封装，但校验与存储策略只有一份，iOS 可直接复用。
2. 只做 `POST /api/v1/users/me/avatar`：改动最小，但下一块业务要上传图片时得复制校验/限额/key 逻辑或回头重构。
3. 预签名直传 OSS/CDN：适合大体量文件，但本机 `local` 驱动和单实例 ECS 场景用不上，还会把后端拆成两套上传流程。

## 非目标

- 不做文件管理/文件库界面、不做批量上传、图片裁剪压缩或转码。
- 不做每用户配额、不做通用文件的引用计数与 GC（头像替换/删除时清理旧对象；未绑定到业务记录的通用上传文件暂不跟踪，留待后续需要时再加清理任务）。
- 不引入 `sveltekit-superforms`；Web 沿用现有 `api()` + `toast` 风格。

## 约束

- 部署：无 Docker/Redis/付费服务；Web 在 `xxx.mypandora.cn`（Cloudflare），API 在 `api-xxx.mypandora.cn`（ECS + PM2 + PostgreSQL），两者**不同源**。
- 响应约定：直接返回数据，不包 `success`；错误走现有 `HttpExceptionFilter` 的统一信封与真实 HTTP 状态码（415 类型不符、413 过大、404 不存在、401 未登录）。
- 安全：`helmet@9` 默认开启 `Cross-Origin-Resource-Policy: same-origin`，会阻止 Web 跨域展示 API 域名的头像，需要在文件读取响应上单独放宽为 `cross-origin`；其余 API 保持严格默认。

## 详细设计

### 1. 契约与数据库

- `packages/contracts/src/storage.ts`（由 `index.ts` 导出）：
  - `uploadedFileSchema`：`{ key: string, url: string, contentType: string, size: number }`。
- `packages/contracts/src/auth.ts`：`authUserSchema` 与 `adminUserSchema` 增加 `avatarKey: string | null`、`avatarUrl: string | null`。
- `apps/api/src/core/database/schema/users.ts`：新增 `avatarKey: varchar('avatar_key', { length: 255 })`；按新表流程生成迁移 `apps/api/drizzle/0001_*.sql` 并 `pnpm db:migrate`。
- `apps/api/src/modules/users/user.types.ts`：`AuthUser` / `AdminUserRecord` 增加 `avatarKey`、`avatarUrl`。
- 只存 `key` 不存 URL：切换 CDN 域名或 `STORAGE_PUBLIC_BASE_URL` 时无需改库，读取时由 `Storage` 现算 `avatarUrl`。

### 2. 公开 URL 配置（`apps/api/src/core/config/app.config.ts` + `storage.module.ts`）

- `local` 驱动：`LocalDisk.publicUrl` = `STORAGE_PUBLIC_BASE_URL`（如 `https://api-xxx.mypandora.cn/api/v1/files`）；开发/测试未配置时默认 `http://localhost:${port}/${apiPrefix}/v1/files`。生产环境 `STORAGE_DRIVER=local` 时要求显式配置 `STORAGE_PUBLIC_BASE_URL`（fail-fast）。
- `oss` 驱动：`S3Disk.publicUrl` = `OSS_CDN_BASE_URL`；生产环境要求显式配置，确保 `url()` 与 `avatarUrl` 可用。
- `.env.example` 与 `README.md` 补充说明。

### 3. 通用文件模块（`apps/api/src/modules/files/`）

- `FilesController`：
  - `POST /api/v1/files`：加 `@Can(AccountPolicy, 'signedIn')`，`@UseInterceptors(FileInterceptor('file', { storage: uploadToDisk({ contentTypes: [...] }), limits: { fileSize: 5 * 1024 * 1024 } }))`，`@UploadedFile() file: StoredUpload`。返回 `201` + `UploadedFile`（直接是 `{ key, url, contentType, size }`）。
  - `GET /api/v1/files/:key`：公开只读，调用官方 `serveFile(storage.disk(), key, { req, res, disposition: 'inline', cacheControl: 'public, max-age=31536000, immutable' })`，并显式 `res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')`。`serveFile` 自带 `nosniff`、Range/ETag、非安全类型强制 `attachment`；`LocalDisk` + `assertValidKey` 保证无路径穿越，缺失文件返回 `404`。UUID key 不可猜，等同于 capability URL。
- `FilesService`：封装允许类型、统一大小上限、`publicUrl(key)`（委托 `storage.disk().url(key)`）与 `removeKey(key)`（best-effort 删除并记录日志）。
- 允许类型：`image/jpeg`、`image/png`、`image/gif`、`image/webp`、`image/avif`、`image/heic`、`application/pdf`；由 `uploadToDisk` 按**文件字节签名**判定，不符直接 `415`、超限 `413`，写入前拒绝。不接受 SVG/HTML/JS。
- key 由 `uploadToDisk` 默认生成（随机 UUID + 检测到的扩展名），**绝不使用客户端文件名**；扁平 key 保证 `:key` 单段路由简单可靠。

### 4. 头像作为第一个消费者

- `UsersController`（或 `AuthController`）新增：
  - `POST /api/v1/users/me/avatar`：需登录，`FileInterceptor('file', { storage: uploadToDisk({ contentTypes: IMAGE_TYPES }), limits: { fileSize: 2 * 1024 * 1024 } })`。服务端流程：读取上传结果 → `usersRepository.updateAvatarKey(userId, file.key)` → 成功后 best-effort 删除旧 `avatar_key`；若 DB 更新失败则删除本次新 key 再抛错。返回更新后的 `AuthUser`（含 `avatarUrl`）。
  - `DELETE /api/v1/users/me/avatar`：清空 `avatar_key` 并 best-effort 删除文件，返回更新后的 `AuthUser`。
- `UsersRepository`：注入全局 `Storage`，在 `toAuthUser` / `toAdminUserRecord` 中统一附加 `avatarKey` 与 `avatarUrl`（有 key 时调 `storage.disk().url(key)`）；新增 `updateAvatarKey(userId, key | null)`。这样 `/auth/me`、管理员用户列表等都自动带上头像，无需逐个 service 补全。
- 替换/删除时的旧文件删除为 best-effort：DB 状态是唯一真相，文件删除失败只记日志，不影响请求结果。

### 5. Web 后台

- `apps/web/src/lib/api/client.ts`：新增 `apiUpload<T>(path, formData, options)`，复用 `parseApiResponse<T>`；**不手动设置 `Content-Type`**（让浏览器带 multipart boundary），保持 `credentials: 'include'` 与 `PUBLIC_API_BASE`。
- `apps/web/src/lib/api/users.ts`（或 `auth.ts`）：`uploadAvatar(file)`、`removeAvatar()`，返回 `AuthUser`。
- `apps/web/src/lib/components/account-panel.svelte`：「个人资料」卡片顶部加头像预览 + 选择图片 + 上传/移除按钮（限制选择 `image/jpeg,image/png,image/webp,image/gif,image/avif`），上传成功后 `auth.setUser(user)`，`errorMessage` 显示 413/415 等后端错误。
- `apps/web/src/lib/components/header.svelte`：`Avatar.Root` 内在 `auth.user.avatarUrl` 存在时渲染 `Avatar.Image`，否则回退现有首字母。
- `apps/web/src/lib/components/admin-users-panel.svelte`：用户列表「用户」列显示小头像（有则图片、无则首字母），便于运维确认。

### 6. 测试与验证

- API 单测/e2e：上传合法图片返回 `key/url` 且字节签名正确；伪装类型的文件 `415`；超限 `413`；`GET /api/v1/files/:key` 返回正确 `Content-Type`、`X-Content-Type-Options: nosniff`、`Cross-Origin-Resource-Policy: cross-origin`；不存在 key 返回 `404`；未登录调用上传接口 `401`；头像设置/替换/删除后 `/auth/me` 与管理员列表的 `avatarKey`/`avatarUrl` 一致，旧文件被删除。
- Web 单测：`apiUpload` 不设置 `Content-Type`、携带 FormData 与 credentials，并按 `parseApiResponse` 抛 `ApiError`。
- 全量回归：`pnpm check && pnpm lint && pnpm test && pnpm build`，涉及 DB/认证时补跑 API e2e。
