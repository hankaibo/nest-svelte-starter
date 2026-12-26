# AGENTS.md

本仓库是全栈脚手架 monorepo：`apps/api`（NestJS 12，ESM）+ `apps/web`（SvelteKit 3 + Svelte 5 + Tailwind 4）+ `packages/contracts`（Zod 共享契约）。改动前先读本文件。

## 工具链 / 命令

- Node >= 24（本机 nvm 26）；pnpm >= 12.30.1（本机 `~/Library/pnpm/bin`）。
- 默认端口：API **3000**、Web **5173**；`WEB_ORIGINS=http://localhost:5173`、`API_PROXY_TARGET=http://localhost:3000`、`STORAGE_PUBLIC_BASE_URL=http://localhost:3000/api/v1/files`。测试用 `API_PORT=0` 绑定临时端口。
- 命令统一在仓库根执行：`pnpm check`、`pnpm lint`、`pnpm test`、`pnpm build`。
- 单包：`pnpm --filter api test|build|check`、`pnpm --filter web test|build|check`。
- 本地 PostgreSQL：`/opt/homebrew/bin/psql`、`/opt/homebrew/bin/createdb`（不在默认 PATH）。
- API e2e：`TEST_DATABASE_URL=postgres://<user>@localhost:5432/nest_svelte_starter_test pnpm --filter api test:e2e`（库名必须以 `_test` 结尾，`test/setup-env.ts` 强制校验；测试会在启动前跑 Drizzle migrations）。

## 部署约束（默认）

- 无 Docker 部署、无 Redis、无付费服务；单实例。
- 前端：Cloudflare（`@sveltejs/adapter-cloudflare`）。
- 后端：单台阿里云 ECS + PM2 + PostgreSQL（`ecosystem.config.cjs`）。
- 存储仅支持 `local` 与 `oss`（阿里云 OSS，可配 CDN 基址）；私有文件签名 URL 在 local 下用 HMAC（`FILE_SIGNING_SECRET` ≥32 字节，轮换用 `FILE_SIGNING_SECRET_PREVIOUS`，`STORAGE_SIGNED_URL_BASE_URL` 默认 `${STORAGE_PUBLIC_BASE_URL}/content`），oss 用原生 presign。

## 架构概览

- 双认证域（两套独立 JWT，无全局 auth guard）：
  - **租户域**（iOS 用户）：`@nestjs/authentication` 的 `globalGuard: false`，Token = `AUTH_JWT_SECRET` / `AUTH_JWT_AUDIENCE=ios`；登录仅支持 **Sign in with Apple**（`AppleIdTokenVerifier` 校验 Apple JWKS；iOS 客户端自行完成 Apple 登录并把 identityToken 换取/发送给后端）。
    - **Token 只带身份 `sub`**，不写 `tenantId`/`role` claims（refresh 原样沿袭 claims，写死会导致角色变更/移除后无法通过刷新修复）。
    - 首次 SIWA 只建 `users` + `user_identities`，不自动建租户；团队租户由 `POST /tenants` 显式创建（`kind='team'`，同事务建 owner membership + 审计 `tenant.created`）；`POST /tenants/personal` 幂等获取/开通个人租户（`kind='personal'`，锁 `users` 行串行化并发、只建一个；`tenants.kind = personal|team` 默认 `team`）。`MyTenant`/`Tenant` 均含 `kind`。
    - 多租户多成员：`memberships` 唯一键 `(tenant_id, user_id)`；角色 `owner(3) > admin(2) > member(1)`（`TENANT_ROLE_VALUES`，默认 `member`）。`GET /tenants` 列出我加入的 active 租户。
    - 租户上下文来自路径 `/tenants/:tenantId/...`：`@UseGuards(AuthenticationGuard, TenantGuard, AuthorizationGuard)`，顺序不可换。`TenantGuard` 每请求查 `memberships` + `tenants`（均 `status='active'`）；非法 uuid/非成员/非 active → 404 `Tenant not found`；角色不足（`@MinRole('admin'|'owner')`）→ 403 `Requires the <role> role`；通过后设置 `request.membership` 并合并 `request.user` 供 `AuthorizationGuard`/`TenantPolicy` 使用。
    - 控制器/服务读取租户上下文用 `@CurrentMembership()`（返回 `{ tenantId, userId, role }`），**不要**用 `@CurrentUser()` 取 `tenantId`/`role`：`@nestjs/authentication` 的 `@CurrentUser()` 读内部 auth state，不会反映 `TenantGuard` 对 `request.user` 的合并。`@CurrentUser()` 只用于身份接口（`/tenant/auth/me`、头像等）。
    - 角色规则：admin 管 admin/member；owner 仅 owner 可授/改/移除；升 owner 仅 owner 可做；至少保留 1 个 active owner（否则 409 `Tenant must keep at least one owner`）。
    - 最后 owner 保护：事务内 `SELECT ... FROM tenants WHERE id = ? FOR UPDATE` 锁租户行 → 独立语句重读操作者 active membership → 条件 UPDATE/DELETE 带 `leavesAnOwner()`（`alias(memberships,'other_owners')` exists 子查询）→ 无行时 `refuse()` 读锁下状态给 404/403/409 → 有行才写审计。
    - 成员移除/停用不 `revokeAll`（`TenantGuard` 每请求即查即生效）；`revokeAll` 只用于平台管理员禁用用户或禁用租户。
    - `audit_events` append-only、与业务写入同事务（`audit(tx, entry)`），被拒请求不写；核心动作：`tenant.created`、`tenant.renamed`、`member.role_changed`、`member.removed`、`tenant.plan_changed`、`tenant.quota_overrides_replaced`；`GET /tenants/:tenantId/audit-events` 需 admin+（`?limit=1..100` 默认 50 倒序）。`actor_type` 为 `user`（`actor_id` = `users.id`）、`platform_admin`（`actor_id` = `platform_admins.id`）或 `system`（`actor_id` = `null`，Apple 回调 / 定时对账自动动作）；`actor_id` 为多态 uuid 无外键。
    - `tenants.slug` 仅展示/唯一（`slugify(name)-<6 hex>`），不参与解析。
  - **平台管理员域**（开发者后台 Web 使用）：独立 `ADMIN_JWT_SECRET` + `AdminAuthGuard` + `platform_admins`；后端通过 Bearer token 鉴权（Web 存 token 于 `sessionStorage` 并在 `Authorization: Bearer` 头携带）。
    - 角色：`platform_admins.role = 'superadmin' | 'admin'`（默认 `admin`，`seed` 与迁移 `0010` 回填首个管理员为 `superadmin`）；角色**不写入 JWT**，由 `AdminAuthGuard` 读 DB 行判定；`AdminSuperAdminGuard` 保护 `/admin/admins/*`（非 superadmin → 403 `{ code: 'ADMIN_FORBIDDEN' }`）。
    - JWT 与令牌失效：管理员 JWT 带 `tv`（`token_version`），`AdminAuthGuard` 每请求校验 `disabledAt` 与 `tokenVersion`；禁用/改密/重置密码递增 `tokenVersion` 使旧 token 立即失效。
    - 登录防爆破：`sign-in` 对未知邮箱也执行 dummy verify，未知邮箱/错误密码/禁用/锁定全部统一返回 401（不泄露账号状态）；连续失败 5 次仍写 15 分钟 `lockedUntil`，但锁定期内输入正确密码可登录并清除失败状态。
    - 密码强度：密码设置类接口统一用 `adminPasswordSchema`（12-128 位，含大小写/数字/符号，拒绝 password/change-me 占位）。
    - 管理接口：`AdminAccountsController`（`AdminAuthGuard, AdminSuperAdminGuard`）提供 `GET/POST /admin/admins`、`GET /admin/admins/audit-events`（最近平台治理审计，`?limit=1..100` 默认 50）、`PATCH /admin/admins/:id/status`、`POST /admin/admins/:id/reset-password`；`POST /admin/auth/change-password` 改本人密码并返回新 token。
    - 并发与治理锁：`createAdmin`/`setAdminStatus` 在事务内用 `PlatformAdminRepository.lockGovernance()`（`pg_advisory_xact_lock(hashtext('platform-admins:governance'))`）串行化；`changePassword`/`resetPassword` 只用 `lockById()` 行锁（不需要全局治理锁）。
    - 治理审计与约束：所有治理写操作写 `platform_audit_events`（`platform_admin.created/enabled/disabled/password_reset/password_changed`），`listAdmins`/`listPlatformAuditEvents` 为只读查询；禁止自禁用和通过治理 API 重置自己密码（改密走 `/admin/auth/change-password`），禁用 superadmin 时要求 active superadmin > 1。
    - 限流守卫复用：`AppThrottlerGuard` 对 `/admin` 请求验签并查到的 active admin 行会挂到 `request.admin`，`AdminAuthGuard` 直接复用，避免重复验签/查库。
- Web 是**仅开发者使用的后台管理台**（无端用户页面）；端用户能力（avatar、示例资源等）保留在 API 中供 iOS 客户端使用，Web 不提供对应 UI。
- 契约在 `packages/contracts/src/*`（Zod）；API 在 `bootstrap.ts` 全局注册内置 `StandardSchemaValidationPipe`，入参用 `@Body({ schema })` / `@Query({ schema })` 校验（**必须写成 `{ schema }` 对象**：Zod schema 自带 `.transform` 工厂方法，裸写 `@Body(schema)` 会被 Nest `isPipeLike` 误判为管道）。管道校验失败返回默认 **400**，由 `HttpExceptionFilter` 把 `string[]` message 拼成字符串：`{ statusCode: 400, message, path, timestamp }`（无 `errors` 字段）；业务域内校验（未知套餐、同步单条失败、Apple 收据、AI 配额等）仍由 service 手动抛 422（部分带 `errors` 对象）。成功响应为直接数据（`{ data, total, ... }` 形态）。`HttpExceptionFilter` 额外透传顶层字符串字段 `code`/`resource`（配额超限 `403 { code: 'QUOTA_EXCEEDED', resource }`），其余自定义字段不会出现在响应里。Swagger（`@nestjs/swagger` 12）原生把 `{ schema }` 转成 JSON body / query 的 OpenAPI 文档，普通 JSON 路由不要再配 `@ApiBody`（其 `schema` 会被反射的 `standardSchema` 覆盖）；multipart 带文本字段的路由（`FilesController.upload`）用本地扩展 Zod schema（`file: z.unknown().optional().meta({ type: 'string', format: 'binary' })` 加 `.meta({ required: ['file', ...] })`）传给 `@Body({ schema })`，纯文件路由（头像）只写 `@ApiBody` 且不挂 `@Body` schema。
- **权益与配额（`modules/entitlements`，P1）**：
  - 套餐定义：`plans`（`code` 主键 + `limits` jsonb），内置 `free/pro/max` 由 `packages/contracts/src/entitlements.ts` 的 `PLAN_LIMITS` 定义；迁移 `0002` 先插默认行再加 `tenants.plan` 外键，`EntitlementService.onModuleInit` 与 `seed.ts` 用 upsert 同步内置套餐（**不要 TRUNCATE `plans`**）。
  - 配额覆写与用量账本：`tenant_quota_overrides` 唯一键 `(tenant_id, key)`，`expires_at` 过期即失效；`tenant_usage`（PK tenant_id，`storage_bytes`；P2 文件模块同事务维护，每日 `FilesMaintenanceService.reconcileStorageUsage` 重算修复）与 `ai_usage_counters`（PK `tenant_id, period, feature`，`feature='*'` 为租户合计，`period=YYYY-MM` UTC；P3 写入）是用量账本。
  - `EntitlementService`：方法 `getEntitlements/getLimits/getUsage/assertAllowed`；有效限额 = 套餐 limits + 未过期覆写。
  - `assertAllowed` 规则：超限抛 `403 { code:'QUOTA_EXCEEDED', resource }`；`storage` 的 `addBytes <= 0` 永远放行（降级后仍可删）；`stores` 由调用方传 `current`（P1 无 stores 表）；`members` 统计 active membership；`aiTokens` 需要 `tokens`；`aiCalls` 默认 1。
  - 降级原则：降级/降覆写不得删除或截断既有数据/账本，只阻止新增。
  - 接口：租户接口 `GET /tenants/:tenantId/usage`（member，用在 `TenantsModule` 同样的 guard 顺序）；管理端 `GET/PUT /admin/tenants/:id/{entitlements,plan,quota-overrides,usage}` + `GET /admin/plans`；改套餐/覆写在事务里 `lockTenant` 并写 `platform_admin` 审计（相同套餐为幂等 no-op 不写审计）。

- **Apple 内购订阅（`modules/billing`）**：
  - 契约与表：`packages/contracts/src/billing.ts`；`apple_subscriptions`（`original_transaction_id` 唯一，`tenant_id` FK cascade）、`apple_subscription_notifications`（`notification_uuid` PK，`tenant_id` FK set null）及 `tenants.plan_source`（迁移 `0006` 把既有非 `free` 套餐回填为 `manual`，防止历史手动套餐被 Apple 自动回退）。
  - 守卫与角色：与 `entitlements` 一致，租户控制器 `@UseGuards(AuthenticationGuard, TenantGuard, AuthorizationGuard)` + `@MinRole('owner')`（sync/restore）或 member（读订阅）；管理端只读 `AdminBillingController` 用 `AdminAuthGuard`；回调 `BillingWebhookController` 用 `@Public() @Can.Anyone()`（真实防伪全靠 JWS 验签）。
  - 状态合并：统一收敛到 `BillingService.applySubscription` 与 `recomputeTenantPlan`（sync/restore/通知/对账共用，勿另写分叉逻辑）；锁顺序固定为「先按 tenantId 升序 `lockTenants(FOR UPDATE)`，再锁订阅行」。
  - 套餐计算：`planSource = manual`（后台手动改套餐写入）时 Apple 事件绝不覆盖 `tenants.plan`；非 manual 有有效订阅（`grantsAccess`：`active` 看 `expiresAt`，`grace_period` 看 `gracePeriodExpiresAt`，`billing_retry` 不给权益）取最高档 `apple_iap` 套餐，无有效订阅且来源为 `apple_iap` 回落 `free` + `default`；降级不改业务数据/账本。
  - JWS 验签：用 `node:crypto` 验 ES256 + x5c 链 + 根证书钉扎（生产默认强制要求 `APPLE_ROOT_CA_PEM`/`PATH`、`APPLE_BUNDLE_ID`、非空 `APPLE_PRODUCT_PLAN_MAP`；未映射 `productId` 抛 422 `APPLE_PRODUCT_UNMAPPED`）。`appAccountToken`（购买时传 `tenantId` UUID）不匹配抛 422，活跃链跨租户抢绑抛 409。
  - 通知去重与防乱序：`notificationUUID` 去重与状态更新同事务，`signedDate` 防乱序；首购未知 `originalTransactionId` 在 `signedDate` 24h 内抛 503 `APPLE_UNKNOWN_SUBSCRIPTION_RETRY`（不入去重表让 Apple 重投），超期记 `unknown_acked` ACK；`TEST` 无交易直接 ACK。
  - 对账与复核：`@Cron('17 * * * *', { waitForCompletion: true })` 做本地到期回扫 + 可选 App Store Server API 轮询（`APPLE_ASC_*` 独立密钥，勿与 SIWA 的 `APPLE_KEY_ID`/`APPLE_PRIVATE_KEY` 混用）；客户端 `sync` 在 API 可用时也调 `getSubscriptionStatusSafe` 复核（失败回退本地 JWS）。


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
    pnpm db:seed       # 写入本地开发种子数据；必须显式设置强 SEED_ADMIN_PASSWORD（≥12 位含大小写/数字/符号），无默认密码、日志不打印密码，已有管理员不改密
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
  - 两域：tenant 域 refresh token 用 `src/modules/tenant-auth/drizzle-refresh-token.store.ts` + `@nestjs/authentication` 的 `TokenService`；平台管理员用 `AdminJwtService`（claims 含 `tv`）+ `AdminAuthGuard` + `PlatformAdminRepository`。管理员锁定/令牌版本字段在 `platform_admins`（`failed_login_attempts`、`locked_until`、`token_version`，迁移 `0009`）。
  - `TenantJwtProvider`（`order: 0`）只按 `claims.sub` 查 active user 返回 `SessionUser`（`tenant-auth.types.ts`）；`AuthUser = SessionUser & { tenantId?: string; role?: TenantRole }` 仅用于 `TenantGuard` 之后（`TenantPolicy` 读 `user.role`）。`GET /tenant/auth/me` 返回 `SessionUser`。
  - 保留原子语义：refresh token `mark used` 条件更新（旧 refresh token 作废，重放旧 token 返回 401 并撤销家族）。
  - 平台管理员禁用 user / 禁用 tenant 时调用 `TokenService.revokeAll` 撤销对应 refresh token 家族。
- **校验/契约（Zod）**：
  - 共享契约在 `packages/contracts/src/*`；API/Web 优先复用；契约边界单测在 `src/contracts.spec.ts`（`tsconfig.json` 已 exclude `*.spec.ts` 避免产物混入 `dist`），随根 `pnpm test` 执行。
  - API 输入校验用全局 `StandardSchemaValidationPipe` + `@Body({ schema })` / `@Query({ schema })`（无自定义 zod pipe / dto 包装文件；入参 schema 失败为 400）。
  - 环境变量/配置在 `src/core/config/app.config.ts` 做 Zod fail-fast；生产环境拒绝占位 `AUTH_JWT_SECRET`/`ADMIN_JWT_SECRET`，`STORAGE_DRIVER=oss` 时要求 OSS 必填项，local 生产环境要求 `FILE_SIGNING_SECRET`（≥32 字节且非占位；`FILE_SIGNING_SECRET_PREVIOUS` 可选只验签），`STORAGE_SIGNED_URL_BASE_URL` 若设置必须是无 query/hash 的 http(s) URL；dev/test 未配置密钥时由 `AUTH_JWT_SECRET` 派生 sha256（因此轮换 `AUTH_JWT_SECRET` 会同时废掉已有签名 URL 与已加密 AI Key，生产应分别配置独立密钥，文档已警告）。端口/池大小/保留期分别用 `portFromEnv`（0..65535，0 供测试临时端口）与 `positiveIntFromEnv`；`APPLE_ENVIRONMENT` 未设默认 `production`，本地沙盒需显式 `sandbox`。
- **管理员安全**：`platform_admins` 失败计数/锁定/`token_version`/`role` 见「双认证域」；`AdminAuthService.signIn/changePassword` 返回 `{ accessToken, user }`，`createAdmin` 返回 `AdminUser`（不暴露 hash，含 `role`），管理操作均需传 actorId 且校验 superadmin。`AdminAuthGuard` 同时校验 `tokenVersion`，`AdminAccountsController` 和管理端洞察/AI 控制器均有路由级 `@Throttle`（60/min）。`AppThrottlerGuard` 继承 `ThrottlerGuard`（`AppModule` 注册为 `APP_GUARD`）：对 path 含 `/admin` 且 Bearer token 验签有效、管理员存在未禁用且 `tokenVersion` 匹配的请求按 `admin:<id>` 计限流键，否则回退 IP；需要在 admin 路由前完成 JWT 验签与一次 DB 查询。
- **存储**：使用官方 `@nestjs/storage`（`StorageModule` 封装）。`STORAGE_DRIVER=local` 用 `LocalDisk`（`STORAGE_LOCAL_DIR`，配置 `signedUrls: { baseUrl: storage.signedUrlBaseUrl, keys: storage.signingKeys }`）；`STORAGE_DRIVER=oss` 用 `S3Disk` 对接阿里云 OSS（S3 兼容 endpoint/AK/SK），`OSS_CDN_BASE_URL` 可作为 public URL/CDN 基址。头像 `POST /api/v1/users/me/avatar` 2 MiB 仍用旧平铺 key（`GET /api/v1/files/:key` 仅在 `users.avatar_key` 仍指向该 key 且用户未禁用时返回，`Cross-Origin-Resource-Policy: cross-origin`；否则 404；`users.avatar_key` 建普通索引 `users_avatar_key_idx`），通用上传已由 P2 租户文件接口取代。
- **文件（`modules/files`，P2）**：
  - `files` 表：`tenantId`、`uploadedBy`、`key`、`sizeBytes`、`contentType`、`sha256`、`purpose`、`visibility = private|public`、`status = active|deleted`、`createdAt`、`deletedAt`；唯一 `key`，索引 `(tenantId,status)`、`(tenantId,purpose,createdAt)`。
  - `file_upload_intents` 表：`tenantId`、`uploadedBy`、`key`、`purpose`、`visibility`、`contentType`、`sizeBytes`、`status = pending|completed|expired|cancelled`、`fileId`、`expiresAt`、`completedAt`；pending 且未过期行占用配额预留，`FilesRepository.sumReservedBytes` 过滤 `expires_at > now()`。
  - key 与 purpose 规则：key 格式 `tenants/<tenantId>/<visibility>/<uuid>.<ext>`；`purpose` 匹配 `/^[a-z0-9][a-z0-9_-]{0,39}$/`。
  - 租户路由：`POST/GET /tenants/:tenantId/files`、`POST /tenants/:tenantId/files/upload-intents`、`POST /tenants/:tenantId/files/upload-intents/:intentId/complete`、`GET /tenants/:tenantId/files/:id/url`、`DELETE /tenants/:tenantId/files/:id`（member 读/传私有、只能删自己的；public 上传与删他人需 admin+）。
  - 匿名路由：`GET/PUT /files/content`（`serveSignedUrl` / `receiveSignedUpload`，仅 LocalDisk 签名 URL 有效）、`GET /files/tenants/:tenantId/public/:filename`（DB 回查 active+public 后 `serveFile`）、`GET /files/:key`（仅兼容旧头像平铺 key）。
  - multipart 上传：multer memory storage + `FileInterceptor('file', { limits: { fileSize: FILES_MAX_UPLOAD_BYTES=10MiB, files: 1 } })`。
  - 直传 staging：先由 `disk.signedUpload(key, ...)` 生成指向 staging key 的 LocalDisk 应用签名 PUT URL 或 S3 原生 presign（`createFileUploadIntentSchema` 限制 contentType 为 JPEG/PNG/WebP/HEIC、sizeBytes 1..50MiB，TTL 10 分钟）。
  - 直传 confirm 落盘：通过 `uploadIntentFinalKey(intent)` 计算最终 key `tenants/<tenantId>/<visibility>/<intent.id><ext>`，把对象 `disk.move` 到最终 key（若 final 已存在直接复用，覆盖并发 confirm/崩溃恢复；`disk.move` 失败但 final 已存在也复用）；之后 `stat`、读取对象前 64 字节 `detectContentType`、流式 SHA-256 全部针对最终 key，避免 presign 窗口内覆盖 staging 造成哈希与实际字节不一致。
  - 直传 confirm 事务与幂等：校验通过后在事务内 `lockTenant` → 复查 `used + reserved(exclude self) + size > limits.storageBytes`（配额不足标记 `cancelled`、清理 final+staging 对象并 413）→ `insertFile`（最终 key + `sha256`）+ `setStorageBytes` + `markUploadIntentCompleted`；重复 complete 返回已入账文件（幂等）。
  - 调度容错：维护任务 `expireUploadIntents`/`reconcileStorageUsage` 与 `OutboxMaintenanceService.cleanup` 均捕获异常并记错误日志、不向调度器抛出。
  - 配额与删除：配额错误统一 **413** `{statusCode:413,message:'Quota exceeded for storage',code:'QUOTA_EXCEEDED',resource:'storage'}`；删除软删 + `max(0, used - size)` + outbox `file.deleted`（`FileDeletedHandler`，consumer `files-object-cleanup`，`FilesService.remove` 事务后 `outbox.notify()`）。
  - 访问 URL：私有 URL 走 `disk.signedUrl(key, { expiresIn: '10m', disposition: 'inline' })`（LocalDisk）或 S3 原生 presign，`expiresAt` 按 now+10m 返回；public URL 为 `storage.disk().url(key)`。
  - 定期维护：`FilesMaintenanceService` 每 10 分钟调用 `expireUploadIntents()`（标记过期 + outbox `file.upload_expired`，payload 带可选 `finalKey`，consumer `files-upload-cleanup` 用 `removeKeys` 清理 staging 与 final 对象），每日 03:00 调 `repository.reconcileStorageUsage()`（单条 upsert SQL，仅更新有漂移的租户）；账号注销个人租户时同时把 pending intent 的对象加入清理；测试直接调用这些方法。
- **HTTP/运维**：全局前缀 `/api`（URI version v1）；Swagger `/docs`（非 prod/test；JSON body/query schema 由 `@Body({ schema })`/`@Query({ schema })` 经 Standard Schema 原生生成）；`HttpExceptionFilter` 由 `AppModule` 的 `APP_FILTER` provider 注册（不要在 `bootstrap.ts` 里再 `useGlobalFilters` 重复实例化）；`GET /api/v1/health` DB down 返回 503；`bootstrap.ts` 用 Nest 内置 `app.useSecurityHeaders()` 启用安全响应头，并用 `app.useGlobalPipes(new StandardSchemaValidationPipe())` 做全局入参校验，并启用 CORS/CSRF（trustedOrigins=WEB_ORIGINS），按 `TRUST_PROXY` 设置 Express trust proxy。
- **AI 网关（`modules/ai`，P3，官方 `@nestjs/ai` 1.1 + `@ai-sdk/openai-compatible`）**：
  - 表结构：`ai_providers`（`id`、`name`、`kind='openai-compatible'`、`baseUrl`、`apiKeyCiphertext`、`apiKeyLast4`、`enabled`）、`ai_features`（`code` 主键，如 `receipt_parse`/`medical_episode_group`/占位 `default`；`providerId` FK restrict、`model`、`maxOutputTokens`、`timeoutMs` 默认 30000、`enabled`）、`ai_usage_events`（每次 `AiGatewayService.run` 一条：`tenantId`、`userId?`、`feature`、`provider`、`model`、`status=pending|ok|error|quota_denied`、`reservedTokens`、`inputTokens/outputTokens/totalTokens`、`latencyMs`、`requestId`、`errorCode`；索引 `(status, created_at)`）。
  - Key 加密：`AiKeyCipher` AES-256-GCM（`v1.<iv>.<tag>.<data>` base64url）；`AI_KEY_ENCRYPTION_SECRET` 32 字节 base64，生产必填且拒占位符，dev/test 未配置时由 `AUTH_JWT_SECRET` 派生（`loadAppConfig().ai.encryptionKeyBase64`）。
  - 模型注册：`AiGatewayModule` 用 `NestAiModule.forRootAsync` 在启动时把启用 feature 注册为同名模型（经可注入的 `AiProviderModelFactory` 创建；e2e 可通过 `overrideProvider(AiProviderModelFactory)` + `@nestjs/ai/testing` 的 `overrideModels(builder, { ... })` 注入 `FakeModel`；DB 无 feature 时注册占位 `default` 防启动失败）。模型/Key/Base URL 启动时固定，改后需重启；feature 的 `enabled`/`timeoutMs`/`maxOutputTokens` 每次调用实时读 DB。
  - `AiGatewayService.run` 预占：查启用 feature/provider（否则 503 `AI_UNAVAILABLE` 不记账）→ 自动生成/使用 `requestId`，用导出 `estimateAiInputTokens`（instructions/prompt/messages JSON/schema 文本拼接按 UTF-8 字节 / 2 向上取整；估算值而非严格上界，对账按实际用量补差、超时任务释放残留预占）估算输入，`reservedTokens = 输入估算 + (maxOutputTokens ?? 512)` → `getLimits` → `AiMeterService.reserveCall`（事务内确保 `'*'` 行存在、`SELECT ... FOR UPDATE` 锁行、检查 `aiMonthlyTokens` 与 `aiMonthlyCalls`，通过则 `calls+1`、写 `status='pending'` 事件并返回 `reservationId`）→ 拒绝时 `recordQuotaDenied` 写 `quota_denied`（`reservedTokens: 0`，不增计数器）并抛 403。
  - `AiGatewayService.run` 结算：调 `ai.generateText/generateObject`（`onUsage` 累计）→ `AiMeterService.reconcileRun`（按 `reservationId` 更新 pending 事件为 `ok/error` + `reconcileReservedUsage`：feature 行 upsert calls+1 与实际 token，`'*'` 行只把预留替换为实际 token）；事件不存在/已结算会抛错回滚。
  - 预占容错与超时清理：对账失败只 `logger.error`，pending 行保留；`AiUsageMaintenanceService` 每 10 分钟调用 `finalizeStaleReservations(STALE_AI_RESERVATION_MS = 1h)`，把超时 pending 更新为 `error`（`reconcile_timeout`）、从 `'*'` 行扣回预留 token 并给 feature calls+1，避免残留预占永久占额度或与事件流脱节。
  - 并发语义：预占阶段串行化避免正常并发超发，但输入估算偏差在在途请求期间可能造成短暂配额软超额，结算后按实际用量对账；`recordQuotaDenied` 失败仍返回 403。
  - 错误映射：`AiModelError`→503 `AI_MODEL_UNAVAILABLE`（`ai_model_error`）、`AiConfigurationError`→503 `AI_UNAVAILABLE`（`ai_configuration`，含启动后新增未加载 feature）、`AiBudgetExceededError`→422 `AI_BUDGET_EXCEEDED`、`AiOutputError`→422 `AI_OUTPUT_INVALID`（`ai_output_invalid`，注意输出不合法时已产生的 token 仍按 `onUsage` 累计记账）、其他→502 `AI_CALL_FAILED`；响应不暴露供应商原始 message/Key。
  - 管理端：`AdminAiController`（`AdminAuthGuard`，模块需导入 `PlatformAdminModule`）：`GET/POST /admin/ai-providers`、`PATCH /admin/ai-providers/:id`、`POST /admin/ai-providers/:id/test`（`@HttpCode(200)`，用 provider 首条 feature.model 或 body.model，失败 502 `AI_PROVIDER_TEST_FAILED` 只记 error.name）、`GET /admin/ai-features`、`PUT /admin/ai-features/:code`。Web `admin-ai-panel.svelte` 已替换原占位卡片（helpers 在 `src/lib/ai.ts`）。
- **通用同步（`modules/sync`）**：
  - 表：`sync_records`（`(tenant_id,resource,record_id)` 当前 `version`、`deleted_at`）、`sync_changes`（append-only，`seq bigserial` 全局游标，`operation=upsert|delete`、`payload jsonb`、`changed_by`）、`sync_mutations`（`(tenant_id,idempotency_key)` 缓存 `SyncPushResult`）。
  - 业务接入导出：`SyncRegistry` 由业务模块在 `onModuleInit` 注册 `SyncResourceHandler { resource, apply(conn, ctx), read? }`；`SyncRecorder.record(conn, input)` 供普通 REST 写接口在业务事务内追加变更（会 `registry.require(resource)`）；两者都从 `SyncModule` 导出（非全局，业务模块需 `imports: [SyncModule]`）。
  - pull：`SyncController` 路由 `GET/POST /tenants/:tenantId/sync/{changes,push}`（member，守卫顺序同其他租户控制器）。pull 用 `since`（bigint 字符串，上限 PG bigint）、`limit`（≤500）、`resources` 过滤，`seq`/`cursor` 序列化为字符串；带 `resources` 时 cursor 是最后匹配行的全局 seq，客户端不能把资源游标复用为全量游标。
  - push 事务模型：对 1..100 条**逐条独立事务**，不再整批原子。每条先按 `sync-idem:<tenant>:<key>` 取 advisory lock 再查 `sync_mutations`；未命中时按记录取 advisory lock，读取 `sync_records.version` 做 `baseVersion` 校验后执行 handler 与写缓存。
  - push 幂等键冲突：同 key 但 resource/recordId/operation 或 `requestHash`（resource/recordId/operation/baseVersion/payload 的规范 JSON SHA-256）不同 → 返回 `status: 'failed'`、`errorCode: 'SYNC_IDEMPOTENCY_CONFLICT'`（HTTP 200，不抛 409）。`sync_mutations.request_hash` 列可空（兼容旧缓存行），新写入必填。
  - push 版本冲突：已有记录省略 `baseVersion` 或传 `0` 均等同于 0；版本不匹配时返回 `conflict` + handler `read()` 快照并缓存。
  - push 正常提交：handler.apply → `appendChange`（内部同样取记录锁，upsert 版本 +1、写变更，delete 强制 `payload=null`）→ 写 mutation（含 `requestHash`）。
  - push 错误隔离：单条 handler 抛出的 4xx/HTTP 异常（未知资源、跨租户、业务校验等）由 `describeClientError` 转为 `status: 'failed'` + `errorCode/errorMessage`（200），5xx/DB 等未映射错误仍抛出并回滚当前条；`failed` 结果 `version: 0, seq: null, payload: null`。
  - REST 写路径铁律：必须先把业务改动与 `SyncRecorder.lockRecord(conn, { tenantId, resource, recordId })` 放在同一事务——**先取记录锁、再写业务行、最后 `SyncRecorder.record`**（`appendChange` 内部复用锁），与 push 锁顺序一致避免死锁；`SampleService.create` 预生成 `randomUUID()` 记录 id 并传 `repository.create(tenantId, userId, dto, tx, id)`。
  - **新增业务表接入同步：注册 handler，并让 REST 写路径在同一事务先 `lockRecord` 再写业务行并调用 `SyncRecorder.record`**。示例 `SampleSyncHandler`/`SampleService` 已接入 `sample_item`；`sync.e2e-spec.ts` 覆盖 REST 写入进流、幂等重试/冲突、毒丸批内隔离、版本冲突、删除墓碑、分页/资源过滤、跨租户隔离。当前 `sync_changes` append-only 不清理、无快照接口。
- **账号导出与注销（`modules/account`，P4）**：
  - 导出：`GET /users/me/export`（`AccountService.exportAccount`：user、identities、memberships、每个 active 租户的 usage + active files（private 10 分钟签名 URL / public 永久 URL）+ `business`（`z.record(string, unknown)`））。业务模块在 `onModuleInit` 向 `AccountExportRegistry`（由 `AccountModule` 导出）注册 `{ key, exportTenant(context) }`，`SampleModule` 的 `SampleExportContributor` 注册 `sampleItems`（不要再改 `AccountService` 硬编码）。
  - 注销路由与锁：`DELETE /users/me`（可选 body `{ authorizationCode? }`，`deleteAccountSchema` 带 `.default({})` 以接受空 body）在单个事务内按 tenant id 排序 `FOR UPDATE` 锁租户。
  - 个人租户清理：唯一 active 成员且 owner → 为该租户所有 active file 加 `file.deleted` outbox 消息并删除 tenant（级联 files/usage/audit/ai/sample）。
  - 退出共享租户：有其他 active owner 或调用者为 admin/member → 只删 membership 并写审计 `member.account_deleted`；共享租户最后 active owner 但仍有其他 active 成员 → 409 `{ code:'TENANT_TRANSFER_REQUIRED', resource: tenantId }` 回滚。
  - 头像与 refresh token：头像加 `user.objects.deleted` outbox（`FileDeletedHandler` consumer `users-objects-cleanup`）+ 删除 users 行（refresh_tokens 无 FK，提交后必须 `tokenService.revokeAll`）。
  - Apple 撤回启用条件：`AppleTokenRevoker` 配置 `APPLE_TEAM_ID`/`APPLE_KEY_ID`/`APPLE_PRIVATE_KEY` 且有 `clientIds`（`APPLE_CLIENT_IDS`）才启用（ES256 `client_secret` 换 authorizationCode → `/auth/revoke`，10s 超时）。
  - Apple 撤回不阻塞注销：未配置或缺少 code 记 warning 后继续。**revoke 端点**返回 `invalid_grant`/`invalid_token` 按 `already_revoked` 视为成功；**exchange 端点**返回 `invalid_grant` 表示 code 无效/过期/已消费（授权状态未知），不视为已撤回，抛 `AppleRevocationPermanentError`。
  - Apple 撤回临时失败：超时/网络/429/5xx/`server_error`/`temporarily_unavailable` 抛 `AppleRevocationTransientError` 并携带尚未成功撤回的凭证（exchange 失败带 authorization_code，revoke 阶段失败带 refresh_token/access_token）。`deleteAccount` 用 `AiKeyCipher` 加密凭证后与删除事务一起写 outbox topic `apple.revocation.retry`（payload `{ credentialKind, credentialCiphertext }`，不存明文）。
  - Apple 撤回异步重试：`AppleRevocationRetryHandler`（consumer `apple-revocation-retry`，`AccountModule` 依赖 `AiInfraModule`）解密调用 `retryRevokeCredential`——`refresh_token`/`access_token` 直接 revoke，`authorization_code` 重新走 `revokeAuthorizationCode` exchange；重试遇 `AppleRevocationPermanentError`（含过期 code exchange 的 `invalid_grant`）由 handler 记 error 日志并正常返回（不重投到死信队列），临时失败继续抛出交给 outbox 重试。
  - 其它 Apple 4xx：抛 `AppleRevocationPermanentError`，记 warning 后结束。
  - `account.e2e-spec.ts` 覆盖：导出可下载、共享租户 409→升 owner→退出、个人租户级联 + vi.waitFor disk 对象清理、非 owner 退租户、Apple 撤回缺失/already_revoked/临时失败 outbox 异步重试/永久失败均 204 的闭环。
- **管理端洞察（`modules/admin-insights`，P5）**：
  - 契约与鉴权：`packages/contracts/src/admin-insights.ts`；`AdminInsightsController`（`AdminAuthGuard`，模块导入 `PlatformAdminModule`）。
  - `GET /admin/files`：`files` join `tenants` + left join `users`，筛选 `search`（租户名/slug/purpose/上传者昵称）/`tenantId`/`purpose`/`visibility`/`status`，倒序分页；`summary` 为全局统计：`activeCount`、`activeBytes`、`deletedCount`、`tenantsWithActiveFiles`（用 `count(*) FILTER` / `count(DISTINCT tenant_id) FILTER`）。
  - 其余接口：`GET /admin/audit-logs`（`audit_events` join `tenants`，支持 `tenantId`/`actorType`/`action` ilike，复用 `toAuditEvent` 并附 `tenantName`）；`GET /admin/events`（直接查 `nest_outbox.messages/dead_letters/inbox`，返回 summary + 最近待投递消息/死信，时间戳 bigint 毫秒转 ISO）。
  - Web 端：`admin-files-panel.svelte`、`admin-audit-panel.svelte`（helper 在 `src/lib/admin-insights.ts`），dashboard 改为侧栏分区（运营概览/租户与用户/AI 网关/文件存储/审计与事件，`?tab=` 驱动），原 `CONSOLE_PLACEHOLDER_SECTIONS` 占位模块已删除。
  - 测试：`admin-insights.e2e-spec.ts` 覆盖鉴权、文件筛选与摘要、审计筛选、outbox 概况。
- **e2e**：
  - 套件与启动：`test/*.e2e-spec.ts`（admin / tenant-auth / files / sample / members / entitlements / ai / account / sync / billing / admin-insights / http-guardrails / route-guard-coverage / openapi-contract，共 14 个域；`http-guardrails` 覆盖公共 `/health`、CSRF 拦截/放行、SIWA 10/min 429 信封、Outbox 过期清理，`test/setup-env.ts` 为此开启 `OUTBOX_CLEANUP_ENABLED=true` 但每小时 cron 在套件运行期内不会触发），`vitest.config.e2e.ts` 配置 `fileParallelism: false`、setupFiles 加载 `test/setup-env.ts`，各 spec 启动前用 Drizzle migrate。
  - 路由守卫覆盖（`route-guard-coverage.e2e-spec.ts`）：用 `DiscoveryService` + `MetadataScanner` 扫描全部 Controller 方法，合并类级/方法级 `GUARDS_METADATA`，按路由类别断言 `AdminAuthGuard`（`/admin/admins/*` 还需 `AdminSuperAdminGuard`）、`AuthenticationGuard + TenantGuard + AuthorizationGuard` 或 `AuthenticationGuard + AuthorizationGuard`；公开路由（`@Public()` / `@Can.Anyone()` 以及 `POST /admin/auth/sign-in`）必须在 `INTENTIONALLY_PUBLIC_ROUTES` 显式列出，新增公开路由需同步更新白名单。共享扫描 helper 在 `test/helpers/controller-routes.ts`。
  - OpenAPI 契约（`openapi-contract.e2e-spec.ts`）：用 `SwaggerModule.createDocument` 生成文档，断言所有带 `@Body` 参数的路由都有 `requestBody`，并抽查登录、租户、文件 multipart（含 `file` 二进制）、管理员状态、同步 push 的 Zod 约束。
  - **测试库防呆**：`test/setup-env.ts` 在设置 `DATABASE_URL` 前调用 `assertE2eDatabaseUrl`（`test/helpers/e2e-db-guard.ts`），强制 URL 合法、`postgres:`/`postgresql:` 协议且库名以 `_test` 结尾（可用 `TEST_DATABASE_URL` 指定），否则在连接 DB 前直接抛错退出，严禁指向开发/生产库。
  - 数据清理与 stub：tenant 域 e2e 用 `app.overrideProvider(AppleIdTokenVerifier)` stub；每个 spec 内联的 `TABLES` 数组须包含 `public.audit_events`（不要包含 `public.plans`，TRUNCATE `tenants ... CASCADE` 会一并清掉权益子表）。
  - `entitlements.e2e-spec.ts`：直接 `app.get(EntitlementService).assertAllowed(...)` 验证配额并将 `tenant_usage`/`ai_usage_counters` 写入断言用量（`QUOTA_EXCEEDED` HTTP 信封由 `http-exception.filter.spec.ts` 覆盖）。
  - `admin.e2e-spec.ts`：直接用 `AdminAuthService.signIn()` 获取 fixture token（避免占满 IP 登录限流），插入管理员时显式给 `role='superadmin'`，`TABLES` 含 `public.platform_audit_events`；覆盖普通 admin 403、统一 401/锁定期正确密码 200、并发互相禁用至少保留 1 个 active superadmin、禁止自重置与平台审计查询。
  - `members.e2e-spec.ts`：直接插 user 并用 `app.get(TokenService).issue()` 签发 token（SIWA 路由 `@Throttle` 为 10 次/分钟，单 IP 不够用），并含 10 租户并发降级/对抗用例。
  - `ai.e2e-spec.ts`：在 compile 前先 TRUNCATE + 插入 baseline provider/feature（注册表只在启动时读 DB），再用 `overrideModels` 覆盖 `default`、`receipt_parse`、`medical_episode_group` 三个模型为同一 `FakeModel`；`beforeEach` 会 TRUNCATE 并重新 seed baseline（模型仍在内存里），raw pg 的 `calls`/token（bigint）需 `Number(...)` 后再断言。
  - `files.e2e-spec.ts`：同样直接签发 token，`TABLES` 含 `public.files`；用 100 字节配额覆写验证上传 413、删除释放与 outbox 清理对象（`vi.waitFor` 轮询 `disk.exists`）、签名 URL 过期 403（`expiresIn: '1s'` 后等 1.1s）、跨租户 404、公开文件删后 404、HEIC/415 白名单、游标分页与 `reconcileStorageUsage()` 漂移修复；`test/setup-env.ts` 已设 `FILE_SIGNING_SECRET`（≥32 字节）。
  - `billing.e2e-spec.ts`：用 `test/helpers/apple-test-jws.ts` 运行时 openssl 生成临时证书链（不入库私钥），在 `beforeAll` `compile()` 前把测试根证书写入 `process.env.APPLE_ROOT_CA_PEM` 后真实验签全链路，并用 `TokenService.issue()` 签发 token；新表有 FK 指向 `tenants`，`TABLES` 清理列表已加入 `apple_subscription_notifications` / `apple_subscriptions`（TRUNCATE CASCADE 也会级联清理，显式列出更清晰）。
  - CI：`.github/workflows/ci.yml` 的 `api-e2e` job 用临时 `postgres:18` service 跑全部 e2e。
- **test:tenant-auth / test:members 的租户路由**：`/tenants/:tenantId/...` 需要在登录后 `POST /tenants`；新增租户域 e2e 先建租户再访问（或直接 SQL 插 membership）。

## 前端（apps/web）约定

- SvelteKit 3（注意与 SvelteKit 2 差异）：
  - `Handle` 类型来自 `@sveltejs/kit/hooks`。
  - 环境变量用 `src/env.ts` + `defineEnvVars()`（`@sveltejs/kit/env`），服务端通过 `$app/env/private` 读取。
  - 导航必须用 `resolve()`（`$app/paths`）并传入带路由组的类型化路由 ID（如 `resolve('/(admin-auth)/login')`、`resolve('/(admin)/dashboard')`）；运行时拼接 query 等确需偏离的地方加定向注释说明。
  - SvelteKit 配置在 `vite.config.js` 的 `sveltekit({ adapter, ... })`，不要新增 `svelte.config.js`（SvelteKit 3 会报错）。
- 代理/错误：`hooks.server.ts` 仅代理 `/api/`，允许 GET/HEAD/POST/PUT/PATCH/DELETE/OPTIONS，请求体上限 10 MiB（Content-Length 与实际读取都校验），上游 fetch 30s 超时，超时 504、网络失败 502，过滤 hop-by-hop 头并保留 multiple `set-cookie`；`handleError` 对未知错误隐藏细节并记录日志，expected error 保留消息。Web 仍是开发/管理用途的纯 SPA，`sessionStorage` token 无法在服务端守卫页面，页面静态资源可见、数据安全由 API 401 兜底。
- 路由与页面：
  - 仅 `/(admin-auth)/login`（平台管理员邮箱密码登录）与 `/(admin)/dashboard`（管理台，侧栏/移动端横向导航，分区通过 `?tab=` 驱动以支持刷新与前进后退：运营概览/租户与用户/AI 网关/文件存储/审计与事件/管理员与密码，常量与解析在 `src/lib/admin-console.ts`）；`/` 重定向到 `/(admin)/dashboard`。
  - 运营概览 `AdminOverview` 并行取 health/tenants/users/files/events 真实指标（`Promise.allSettled` 局部降级）；租户列表与详情改为上下两张卡片展示成员、用量进度条、改套餐与配额覆写表单（`admin-tenants-panel.svelte`；格式化/校验 helper 在 `src/lib/entitlements.ts`，有单测）。
  - 管理台共享组件：`admin-panel-header`、`admin-search-form`、`admin-pagination`、`admin-error-state`、`admin-empty-state`、`admin-usage-bar`；`AdminFilesPanel`/`AdminAuditPanel` 见 `modules/admin-insights` 条目。
  - `admin-accounts-panel.svelte`：所有管理员可改自己密码，superadmin 可列出/创建/启停/重置管理员，普通管理员看到无权限提示；API 在 `src/lib/api/admin.ts` / `admin-auth.ts`，类型含 `PlatformAdminRole`。没有未接接口的占位卡片。
- `#lib` 别名：`#lib/* -> ./src/lib/*`。TS 导入带 `.js`/`.svelte` 扩展名（目录组件用 `/index.js`）。
- API 调用：浏览器端统一走 `src/lib/api/client.ts`（无 credentials，`Authorization: Bearer` 携带平台管理员 token，存于 `sessionStorage` 的 `admin_access_token`）；类型优先从 `#lib/api/types.js`（re-export `@starter/contracts`）。
- UI：`src/lib/components/ui/**` 为 shadcn-svelte nova 风格组件；保持显式 `Props` 类型（避免 `no-unsafe-*`）。
- Svelte 5 一律 runes（`$props/$state/$derived/$effect`）。
- 测试：Vitest `expect.requireAssertions: true`；避免无 await 的 async mock（用 `Promise.resolve(...)`）。

## 变更后回归

- 至少：`pnpm check && pnpm lint && pnpm test && pnpm build`。
- 涉及 DB/认证/文件/outbox/租户：再跑 API e2e（test DB）；改 `modules/tenants` 时重点看 `test/members.e2e-spec.ts` 的并发 owner 用例。

- 历史设计/计划文档索引：`docs/superpowers/README.md`（plans/specs 为历史记录，端口等默认值已同步为 3000/5173）。
- 本地 `.env` 必须显式设强 `SEED_ADMIN_PASSWORD`；dev 未单独配置签名/AI 加密密钥时从 `AUTH_JWT_SECRET` 派生，轮换该值会同时影响两者。
