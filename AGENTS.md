# AGENTS.md

本仓库是全栈脚手架 monorepo：`apps/api`（NestJS 12，ESM）+ `apps/web`（SvelteKit 3 + Svelte 5 + Tailwind 4）+ `packages/contracts`（Zod 共享契约）。改动前先读本文件。

## 工具链 / 命令

- Node >= 24（本机 nvm 26）；pnpm >= 10（本机 `~/Library/pnpm/bin`）。
- 命令统一在仓库根执行：`pnpm check`、`pnpm lint`、`pnpm test`、`pnpm build`。
- 单包：`pnpm --filter api test|build|check`、`pnpm --filter web test|build|check`。
- 本地 PostgreSQL：`/opt/homebrew/bin/psql`、`/opt/homebrew/bin/createdb`（不在默认 PATH）。
- API e2e：`TEST_DATABASE_URL=postgres://<user>@localhost:5432/nest_svelte_starter_test pnpm --filter api test:e2e`（测试会在启动前跑 Drizzle migrations）。

## 部署约束（默认）

- 无 Docker 部署、无 Redis、无付费服务；单实例。
- 前端：Cloudflare（`@sveltejs/adapter-cloudflare`）。
- 后端：单台阿里云 ECS + PM2 + PostgreSQL（`ecosystem.config.cjs`）。
- 存储仅支持 `local` 与 `oss`（阿里云 OSS，可配 CDN 基址）。

## 架构概览

- 双认证域（两套独立 JWT，无全局 auth guard）：
  - **租户域**（iOS 用户）：`@nestjs/authentication` 的 `globalGuard: false`，Token = `AUTH_JWT_SECRET` / `AUTH_JWT_AUDIENCE=ios`；租户登录仅支持 **Sign in with Apple**（`AppleIdTokenVerifier` 校验 Apple JWKS；iOS 客户端自行完成 Apple 登录并把 identityToken 换取/发送给后端）。租户数据按 `tenantId` 隔离（repository 层 `tenant_id` 过滤；越权 404）。
  - **平台管理员域**（开发者后台 Web 使用）：独立 `ADMIN_JWT_SECRET` + `AdminAuthGuard` + `platform_admins`；后端通过 Bearer token 鉴权（Web 存 token 于 `sessionStorage` 并在 `Authorization: Bearer` 头携带）。
- Web 是**仅开发者使用的后台管理台**（无端用户页面）；端用户能力（avatar、示例资源等）保留在 API 中供 iOS 客户端使用，Web 不提供对应 UI。
- 契约在 `packages/contracts/src/*`（Zod）；API 用 `zBody(schema)` 校验，错误保持 `422 + { statusCode, message: 'Validation failed', errors: Record<string,string> }`；成功响应为直接数据（`{ data, total, ... }` 形态）。

## 后端（apps/api）约定

- ESM + `module: NodeNext`：相对导入必须写 `.js` 扩展名。路径别名 `@core/*`、`@modules/*`、`@shared/*`。
- **DB/ORM（Drizzle）**：
  - Schema：`src/core/database/schema/*.ts`，统一由 `schema/index.ts` 导出。
  - DB client：`src/core/database/database.ts`（`pg.Pool` + `drizzle(pool, { schema, casing: 'snake_case' })`）；Nest 模块 `DatabaseModule` 提供 `PG_POOL`/`DRIZZLE`。
  - 迁移：`apps/api/drizzle/*.sql`，配置 `apps/api/drizzle.config.ts`。以下命令均读取根 `.env`：
    ```bash
    pnpm db:generate   # 根据 schema 生成迁移 SQL
    pnpm db:migrate    # 应用待执行迁移
    pnpm db:push       # 直接将 schema 同步到数据库（不适合生产迁移流程）
    pnpm db:studio     # 打开 Drizzle Studio
    pnpm db:seed       # 写入本地开发种子数据
    pnpm db:reset      # 用 TRUNCATE ... CASCADE 清空业务表与 outbox 数据表，保留 drizzle.__drizzle_migrations 与 nest_outbox.migrations；生产环境需 ALLOW_DB_RESET=true
    ```
  - 新表流程：改 schema -> `pnpm db:generate` -> 检查 SQL -> `pnpm db:migrate`。
- **Outbox（@nestjs/outbox）**：
  - 使用 `PostgresOutboxStore` + `fromDrizzle(db)`，配置 `migrate: false`。
  - `apps/api/drizzle/0000_init.sql` 内含 `nest_outbox` schema/tables；若升级 `@nestjs/outbox`，需用 `PostgresOutboxStore.migrationSql()` 对齐 outbox SQL/版本。
  - 业务写入与 outbox 必须同事务：`this.db.transaction(async (tx) => { ...; await outbox.add(tx, message); })`。
  - 消费者用 `@OnOutboxMessage({ topic, consumer })`，`consumer` 名称保持稳定（inbox 去重）。
  - 定时清理：`OutboxMaintenanceService`（`@nestjs/schedule`）按保留期清理 inbox/dead letters（`OUTBOX_*` 配置），不要清理 pending 消息。
- **认证**：
  - 两域 Store：tenant 域 session/refresh token 用 `src/modules/auth/store/drizzle-authentication.store.ts`；平台管理员用 `AdminJwtService` + `AdminAuthGuard` + `PlatformAdminRepository`。
  - 保留原子语义：refresh token `mark used` 条件更新（旧 refresh token 作废，重放旧 token 返回 401 并撤销家族）；租户 token 使用 `DELETE ... RETURNING` 原子消费。
  - Session/JWT provider 顺序保持 `order: 0/1`（见 `providers/*`）。`AuthUser` 映射在 `src/modules/users/user.types.ts`。
  - 禁用 tenant/user 时调用 `TokenService.revokeAll` 撤销对应 refresh token 家族。
- **校验/契约（Zod）**：
  - 共享契约在 `packages/contracts/src/*`；API/Web 优先复用。
  - API 输入校验用 `src/shared/zod-validation.pipe.ts`（`zBody(schema)`）。
  - 环境变量/配置在 `src/core/config/app.config.ts` 做 Zod fail-fast；生产环境拒绝占位 `AUTH_JWT_SECRET`/`ADMIN_JWT_SECRET`，`STORAGE_DRIVER=oss` 时要求 OSS 必填项。
- **存储**：使用官方 `@nestjs/storage`（`StorageModule` 封装）。`STORAGE_DRIVER=local` 用 `LocalDisk`（`STORAGE_LOCAL_DIR`）；`STORAGE_DRIVER=oss` 用 `S3Disk` 对接阿里云 OSS（S3 兼容 endpoint/AK/SK），`OSS_CDN_BASE_URL` 可作为 public URL/CDN 基址。文件约束：通用上传 `POST /api/v1/files` 5 MiB，头像 `POST /api/v1/users/me/avatar` 2 MiB，字节签名白名单（PNG/JPEG/WebP），key 为 UUID，不接受 SVG；公开读取 `GET /api/v1/files/:key` 返回 `Cross-Origin-Resource-Policy: cross-origin`。
- **HTTP/运维**：全局前缀 `/api`（URI version v1）；Swagger `/docs`（非 prod/test）；`GET /api/v1/health` DB down 返回 503；`bootstrap.ts` 启用 helmet/CORS/CSRF（trustedOrigins=WEB_ORIGINS）并按 `TRUST_PROXY` 设置 Express trust proxy。
- **e2e**：`test/*.e2e-spec.ts`（admin / tenant-auth / files / sample）启动前用 Drizzle migrate；tenant 域 e2e 用 `app.overrideProvider(AppleIdTokenVerifier)` stub。

## 前端（apps/web）约定

- SvelteKit 3（注意与 SvelteKit 2 差异）：
  - `Handle` 类型来自 `@sveltejs/kit/hooks`。
  - 环境变量用 `src/env.ts` + `defineEnvVars()`（`@sveltejs/kit/env`），服务端通过 `$app/env/private` 读取。
  - 导航必须用 `resolve()`（`$app/paths`）并传入带路由组的类型化路由 ID（如 `resolve('/(admin-auth)/login')`、`resolve('/(admin)/dashboard')`）；运行时拼接 query 等确需偏离的地方加定向注释说明。
  - SvelteKit 配置在 `vite.config.js` 的 `sveltekit({ adapter, ... })`，不要新增 `svelte.config.js`（SvelteKit 3 会报错）。
- 路由：仅 `/(admin-auth)/login`（平台管理员邮箱密码登录）与 `/(admin)/dashboard`（管理台）；`/` 重定向到 `/(admin)/dashboard`。
- `#lib` 别名：`#lib/* -> ./src/lib/*`。TS 导入带 `.js`/`.svelte` 扩展名（目录组件用 `/index.js`）。
- API 调用：浏览器端统一走 `src/lib/api/client.ts`（无 credentials，`Authorization: Bearer` 携带平台管理员 token，存于 `sessionStorage` 的 `admin_access_token`）；类型优先从 `#lib/api/types.js`（re-export `@starter/contracts`）。
- UI：`src/lib/components/ui/**` 为 shadcn-svelte nova 风格组件；保持显式 `Props` 类型（避免 `no-unsafe-*`）。
- Svelte 5 一律 runes（`$props/$state/$derived/$effect`）。
- 测试：Vitest `expect.requireAssertions: true`；避免无 await 的 async mock（用 `Promise.resolve(...)`）。

## 变更后回归

- 至少：`pnpm check && pnpm lint && pnpm test && pnpm build`。
- 涉及 DB/认证/文件/outbox：再跑 API e2e（test DB）。
