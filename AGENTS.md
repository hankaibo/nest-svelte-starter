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
- 存储仅支持 `local` 与 `oss`（阿里云 OSS，可配 CDN 基址）；私有文件签名 URL 在 local 下用 HMAC（`FILE_SIGNING_SECRET` ≥32 字节，轮换用 `FILE_SIGNING_SECRET_PREVIOUS`，`STORAGE_SIGNED_URL_BASE_URL` 默认 `${STORAGE_PUBLIC_BASE_URL}/content`），oss 用原生 presign。

## 架构概览

- 双认证域（两套独立 JWT，无全局 auth guard）：
  - **租户域**（iOS 用户）：`@nestjs/authentication` 的 `globalGuard: false`，Token = `AUTH_JWT_SECRET` / `AUTH_JWT_AUDIENCE=ios`；登录仅支持 **Sign in with Apple**（`AppleIdTokenVerifier` 校验 Apple JWKS；iOS 客户端自行完成 Apple 登录并把 identityToken 换取/发送给后端）。
    - **Token 只带身份 `sub`**，不写 `tenantId`/`role` claims（refresh 原样沿袭 claims，写死会导致角色变更/移除后无法通过刷新修复）。
    - 首次 SIWA 只建 `users` + `user_identities`，不自动建租户；租户由 `POST /tenants` 显式创建（同事务建 owner membership + 审计 `tenant.created`）。
    - 多租户多成员：`memberships` 唯一键 `(tenant_id, user_id)`；角色 `owner(3) > admin(2) > member(1)`（`TENANT_ROLE_VALUES`，默认 `member`）。`GET /tenants` 列出我加入的 active 租户。
    - 租户上下文来自路径 `/tenants/:tenantId/...`：`@UseGuards(AuthenticationGuard, TenantGuard, AuthorizationGuard)`，顺序不可换。`TenantGuard` 每请求查 `memberships` + `tenants`（均 `status='active'`）；非法 uuid/非成员/非 active → 404 `Tenant not found`；角色不足（`@MinRole('admin'|'owner')`）→ 403 `Requires the <role> role`；通过后设置 `request.membership` 并合并 `request.user` 供 `AuthorizationGuard`/`TenantPolicy` 使用。
    - 控制器/服务读取租户上下文用 `@CurrentMembership()`（返回 `{ tenantId, userId, role }`），**不要**用 `@CurrentUser()` 取 `tenantId`/`role`：`@nestjs/authentication` 的 `@CurrentUser()` 读内部 auth state，不会反映 `TenantGuard` 对 `request.user` 的合并。`@CurrentUser()` 只用于身份接口（`/tenant/auth/me`、头像等）。
    - 角色规则：admin 管 admin/member；owner 仅 owner 可授/改/移除；升 owner 仅 owner 可做；至少保留 1 个 active owner（否则 409 `Tenant must keep at least one owner`）。
    - 最后 owner 保护：事务内 `SELECT ... FROM tenants WHERE id = ? FOR UPDATE` 锁租户行 → 独立语句重读操作者 active membership → 条件 UPDATE/DELETE 带 `leavesAnOwner()`（`alias(memberships,'other_owners')` exists 子查询）→ 无行时 `refuse()` 读锁下状态给 404/403/409 → 有行才写审计。
    - 成员移除/停用不 `revokeAll`（`TenantGuard` 每请求即查即生效）；`revokeAll` 只用于平台管理员禁用用户或禁用租户。
    - `audit_events` append-only、与业务写入同事务（`audit(tx, entry)`），被拒请求不写；核心动作：`tenant.created`、`tenant.renamed`、`member.role_changed`、`member.removed`、`tenant.plan_changed`、`tenant.quota_overrides_replaced`；`GET /tenants/:tenantId/audit-events` 需 admin+（`?limit=1..100` 默认 50 倒序）。`actor_type` 为 `user`（`actor_id` = `users.id`）、`platform_admin`（`actor_id` = `platform_admins.id`）或 `system`（`actor_id` = `null`，Apple 回调 / 定时对账自动动作）；`actor_id` 为多态 uuid 无外键。
    - `tenants.slug` 仅展示/唯一（`slugify(name)-<6 hex>`），不参与解析。
  - **平台管理员域**（开发者后台 Web 使用）：独立 `ADMIN_JWT_SECRET` + `AdminAuthGuard` + `platform_admins`；后端通过 Bearer token 鉴权（Web 存 token 于 `sessionStorage` 并在 `Authorization: Bearer` 头携带）。
- Web 是**仅开发者使用的后台管理台**（无端用户页面）；端用户能力（avatar、示例资源等）保留在 API 中供 iOS 客户端使用，Web 不提供对应 UI。
- 契约在 `packages/contracts/src/*`（Zod）；API 用 `zBody(schema)` 校验，错误保持 `422 + { statusCode, message: 'Validation failed', errors: Record<string,string> }`（域内校验如未知套餐也手动抛同样形态的 422）；成功响应为直接数据（`{ data, total, ... }` 形态）。`HttpExceptionFilter` 额外透传顶层字符串字段 `code`/`resource`（配额超限 `403 { code: 'QUOTA_EXCEEDED', resource }`），其余自定义字段不会出现在响应里。
- **权益与配额（`modules/entitlements`，P1）**：`plans`（`code` 主键 + `limits` jsonb）为套餐定义，内置 `free/pro/max` 由 `packages/contracts/src/entitlements.ts` 的 `PLAN_LIMITS` 定义；迁移 `0002` 先插默认行再加 `tenants.plan` 外键，`EntitlementService.onModuleInit` 与 `seed.ts` 用 upsert 同步内置套餐（不要 TRUNCATE `plans`）。`tenant_quota_overrides` 唯一键 `(tenant_id, key)`，`expires_at` 过期即失效；`tenant_usage`（PK tenant_id，`storage_bytes`；P2 文件模块同事务维护，每日 `FilesMaintenanceService.reconcileStorageUsage` 重算修复）与 `ai_usage_counters`（PK `tenant_id, period, feature`，`feature='*'` 为租户合计，`period=YYYY-MM` UTC；P3 写入）是用量账本。`EntitlementService`：`getEntitlements/getLimits/getUsage/assertAllowed`；有效限额 = 套餐 limits + 未过期覆写；`assertAllowed` 超限抛 `403 { code:'QUOTA_EXCEEDED', resource }`，`storage` 的 `addBytes <= 0` 永远放行（降级后仍可删），`stores` 由调用方传 `current`（P1 无 stores 表），`members` 统计 active membership，`aiTokens` 需要 `tokens`，`aiCalls` 默认 1。降级/降覆写不得删除或截断既有数据/账本，只阻止新增。租户接口 `GET /tenants/:tenantId/usage`（member，用在 `TenantsModule` 同样的 guard 顺序）；管理端 `GET/PUT /admin/tenants/:id/{entitlements,plan,quota-overrides,usage}` + `GET /admin/plans`，改套餐/覆写在事务里 `lockTenant` 并写 `platform_admin` 审计（相同套餐为幂等 no-op 不写审计）。

- **Apple 内购订阅（`modules/billing`）**：契约 `packages/contracts/src/billing.ts`；表 `apple_subscriptions`（`original_transaction_id` 唯一，`tenant_id` FK cascade）与 `apple_subscription_notifications`（`notification_uuid` PK，`tenant_id` FK set null）及 `tenants.plan_source`（迁移 `0006` 把既有非 `free` 套餐回填为 `manual`，防止历史手动套餐被 Apple 自动回退）。守卫与 `entitlements` 一致：租户控制器 `@UseGuards(AuthenticationGuard, TenantGuard, AuthorizationGuard)` + `@MinRole('owner')`（sync/restore）或 member（读订阅），管理端只读 `AdminBillingController` 用 `AdminAuthGuard`，回调 `BillingWebhookController` 用 `@Public() @Can.Anyone()`（真实防伪全靠 JWS 验签）。状态合并统一收敛到 `BillingService.applySubscription` 与 `recomputeTenantPlan`，sync/restore/通知/对账共用，勿另写分叉逻辑；锁顺序固定为「先按 tenantId 升序 `lockTenants(FOR UPDATE)`，再锁订阅行」。`planSource = manual`（后台手动改套餐写入）时 Apple 事件绝不覆盖 `tenants.plan`；非 manual 有有效订阅（`grantsAccess`：`active` 看 `expiresAt`，`grace_period` 看 `gracePeriodExpiresAt`，`billing_retry` 不给权益）取最高档 `apple_iap` 套餐，无有效订阅且来源为 `apple_iap` 回落 `free` + `default`；降级不改业务数据/账本。JWS 用 `node:crypto` 验 ES256 + x5c 链 + 根证书钉扎（生产默认强制要求 `APPLE_ROOT_CA_PEM`/`PATH`、`APPLE_BUNDLE_ID`、非空 `APPLE_PRODUCT_PLAN_MAP`，未映射 `productId` 抛 422 `APPLE_PRODUCT_UNMAPPED`）。`appAccountToken`（购买时传 `tenantId` UUID）不匹配抛 422，活跃链跨租户抢绑抛 409。通知 `notificationUUID` 去重与状态更新同事务，`signedDate` 防乱序；首购未知 `originalTransactionId` 在 `signedDate` 24h 内抛 503 `APPLE_UNKNOWN_SUBSCRIPTION_RETRY`（不入去重表让 Apple 重投），超期记 `unknown_acked` ACK；`TEST` 无交易直接 ACK。对账 `@Cron('17 * * * *', { waitForCompletion: true })` 做本地到期回扫 + 可选 App Store Server API 轮询（`APPLE_ASC_*` 独立密钥，勿与 SIWA 的 `APPLE_KEY_ID`/`APPLE_PRIVATE_KEY` 混用），客户端 `sync` 在 API 可用时也调 `getSubscriptionStatusSafe` 复核（失败回退本地 JWS）。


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
  - 两域：tenant 域 refresh token 用 `src/modules/tenant-auth/drizzle-refresh-token.store.ts` + `@nestjs/authentication` 的 `TokenService`；平台管理员用 `AdminJwtService` + `AdminAuthGuard` + `PlatformAdminRepository`。
  - `TenantJwtProvider`（`order: 0`）只按 `claims.sub` 查 active user 返回 `SessionUser`（`tenant-auth.types.ts`）；`AuthUser = SessionUser & { tenantId?: string; role?: TenantRole }` 仅用于 `TenantGuard` 之后（`TenantPolicy` 读 `user.role`）。`GET /tenant/auth/me` 返回 `SessionUser`。
  - 保留原子语义：refresh token `mark used` 条件更新（旧 refresh token 作废，重放旧 token 返回 401 并撤销家族）。
  - 平台管理员禁用 user / 禁用 tenant 时调用 `TokenService.revokeAll` 撤销对应 refresh token 家族。
- **校验/契约（Zod）**：
  - 共享契约在 `packages/contracts/src/*`；API/Web 优先复用。
  - API 输入校验用 `src/shared/zod-validation.pipe.ts`（`zBody(schema)`）。
  - 环境变量/配置在 `src/core/config/app.config.ts` 做 Zod fail-fast；生产环境拒绝占位 `AUTH_JWT_SECRET`/`ADMIN_JWT_SECRET`，`STORAGE_DRIVER=oss` 时要求 OSS 必填项，local 生产环境要求 `FILE_SIGNING_SECRET`（≥32 字节且非占位；`FILE_SIGNING_SECRET_PREVIOUS` 可选只验签），`STORAGE_SIGNED_URL_BASE_URL` 若设置必须是无 query/hash 的 http(s) URL；dev/test 未配置密钥时由 `AUTH_JWT_SECRET` 派生 sha256。
- **存储**：使用官方 `@nestjs/storage`（`StorageModule` 封装）。`STORAGE_DRIVER=local` 用 `LocalDisk`（`STORAGE_LOCAL_DIR`，配置 `signedUrls: { baseUrl: storage.signedUrlBaseUrl, keys: storage.signingKeys }`）；`STORAGE_DRIVER=oss` 用 `S3Disk` 对接阿里云 OSS（S3 兼容 endpoint/AK/SK），`OSS_CDN_BASE_URL` 可作为 public URL/CDN 基址。头像 `POST /api/v1/users/me/avatar` 2 MiB 仍用旧平铺 key（`GET /api/v1/files/:key` 返回 `Cross-Origin-Resource-Policy: cross-origin`），通用上传已由 P2 租户文件接口取代。
- **文件（`modules/files`，P2）**：`files` 表（`tenantId`、`uploadedBy`、`key`、`sizeBytes`、`contentType`、`sha256`、`purpose`、`visibility = private|public`、`status = active|deleted`、`createdAt`、`deletedAt`；唯一 `key`，索引 `(tenantId,status)`、`(tenantId,purpose,createdAt)`）。key 格式 `tenants/<tenantId>/<visibility>/<uuid>.<ext>`，`purpose` 匹配 `/^[a-z0-9][a-z0-9_-]{0,39}$/`。路由：`POST/GET /tenants/:tenantId/files`、`GET /tenants/:tenantId/files/:id/url`、`DELETE /tenants/:tenantId/files/:id`（member 读/传私有、只能删自己的；public 上传与删他人需 admin+）；匿名读取 `GET /files/content`（`serveSignedUrl`，仅 LocalDisk 签名 URL 有效，否则 403/404）、`GET /files/tenants/:tenantId/public/:filename`（DB 回查 active+public 后 `serveFile`）、`GET /files/:key`（仅兼容旧头像平铺 key）。上传为 multer memory storage + `FileInterceptor('file', { limits: { fileSize: FILES_MAX_UPLOAD_BYTES=10MiB, files: 1 } })`，用 `detectContentType` 白名单 JPEG/PNG/WebP/HEIC（AVIF/GIF/PDF/SVG 415）；先 `entitlementService.assertAllowed(storage)` 并把 `ForbiddenException QUOTA_EXCEEDED` 映射为 **413** `{statusCode:413,message:'Quota exceeded for storage',code:'QUOTA_EXCEEDED',resource:'storage'}`，写对象后在事务里 `lockTenant` → 复查 `used + size > limits.storageBytes`（413 并删对象）→ `insertFile` + `setStorageBytes`；删除软删 + `max(0, used - size)` + outbox `file.deleted`（`FileDeletedHandler`，consumer `files-object-cleanup`，`FilesService.remove` 事务后 `outbox.notify()`）。私有 URL 走 `disk.signedUrl(key, { expiresIn: '10m', disposition: 'inline' })`（LocalDisk）或 S3 原生 presign，`expiresAt` 按 now+10m 返回；public URL 为 `storage.disk().url(key)`。`FilesMaintenanceService` `@Cron(EVERY_DAY_AT_3AM)` 调 `repository.reconcileStorageUsage()`（单条 upsert SQL，仅更新有漂移的租户），测试直接调用该方法。
- **HTTP/运维**：全局前缀 `/api`（URI version v1）；Swagger `/docs`（非 prod/test）；`GET /api/v1/health` DB down 返回 503；`bootstrap.ts` 启用 helmet/CORS/CSRF（trustedOrigins=WEB_ORIGINS）并按 `TRUST_PROXY` 设置 Express trust proxy。
- **AI 网关（`modules/ai`，P3，官方 `@nestjs/ai` 1.1 + `@ai-sdk/openai-compatible`）**：表 `ai_providers`（`id`、`name`、`kind='openai-compatible'`、`baseUrl`、`apiKeyCiphertext`、`apiKeyLast4`、`enabled`）、`ai_features`（`code` 主键，如 `receipt_parse`/`medical_episode_group`/占位 `default`；`providerId` FK restrict、`model`、`maxOutputTokens`、`timeoutMs` 默认 30000、`enabled`）、`ai_usage_events`（每次 `AiGatewayService.run` 一条：`tenantId`、`userId?`、`feature`、`provider`、`model`、`status=ok|error|quota_denied`、`inputTokens/outputTokens/totalTokens`、`latencyMs`、`requestId`、`errorCode`）。`AiKeyCipher` AES-256-GCM（`v1.<iv>.<tag>.<data>` base64url）；`AI_KEY_ENCRYPTION_SECRET` 32 字节 base64，生产必填且拒占位符，dev/test 未配置时由 `AUTH_JWT_SECRET` 派生（`loadAppConfig().ai.encryptionKeyBase64`）。`AiGatewayModule` 用 `NestAiModule.forRootAsync` 在启动时把启用 feature 注册为同名模型（经可注入的 `AiProviderModelFactory` 创建，e2e 可通过 `overrideProvider(AiProviderModelFactory)` + `@nestjs/ai/testing` 的 `overrideModels(builder, { ... })` 注入 `FakeModel`；DB 无 feature 时注册占位 `default` 防启动失败）。模型/Key/Base URL 启动时固定，改后需重启；feature 的 `enabled`/`timeoutMs`/`maxOutputTokens` 每次调用实时读 DB。`AiGatewayService.run` 流程：查启用 feature/provider（否则 503 `AI_UNAVAILABLE` 不记账）→ `getLimits` + 当月 `feature='*'` 计数判 `aiMonthlyTokens`（`used >= limit`）/`aiMonthlyCalls`（`used + 1 > limit`）→ 拒绝时记 `quota_denied` 事件（不增计数器）并抛 `quotaExceeded` 403 → `ai.generateText/generateObject`（call-level `timeout`/`maxOutputTokens`，`onUsage` 累计用量）→ `AiMeterService.recordRun` 事务写 1 条事件 + `addUsageCounters` 单条 SQL 同时 upsert feature 行与 `'*'` 行（`calls+1` 与 token 累加，仅 `ok`/`error`；SQL 用 `${tenantId}::uuid`）；记账失败只 `logger.error` 不阻断业务。错误映射：`AiModelError`→503 `AI_MODEL_UNAVAILABLE`（`ai_model_error`）、`AiConfigurationError`→503 `AI_UNAVAILABLE`（`ai_configuration`，含启动后新增未加载 feature）、`AiBudgetExceededError`→422 `AI_BUDGET_EXCEEDED`、`AiOutputError`→422 `AI_OUTPUT_INVALID`（`ai_output_invalid`，注意输出不合法时已产生的 token 仍按 `onUsage` 累计记账）、其他→502 `AI_CALL_FAILED`；响应不暴露供应商原始 message/Key。管理端 `AdminAiController`（`AdminAuthGuard`，模块需导入 `PlatformAdminModule`）：`GET/POST /admin/ai-providers`、`PATCH /admin/ai-providers/:id`、`POST /admin/ai-providers/:id/test`（`@HttpCode(200)`，用 provider 首条 feature.model 或 body.model，失败 502 `AI_PROVIDER_TEST_FAILED` 只记 error.name）、`GET /admin/ai-features`、`PUT /admin/ai-features/:code`。Web `admin-ai-panel.svelte` 已替换原占位卡片（helpers 在 `src/lib/ai.ts`）。
- **账号导出与注销（`modules/account`，P4）**：`GET /users/me/export`（`AccountService.exportAccount`：user、identities、memberships、每个 active 租户的 usage + active files（private 10 分钟签名 URL / public 永久 URL）+ `business.sampleItems`；接入新业务表在 `exportAccount` 的 business 段追加）；`DELETE /users/me`（可选 body `{ authorizationCode? }`，`deleteAccountSchema` 带 `.default({})` 以接受空 body）在单个事务内按 tenant id 排序 `FOR UPDATE` 锁租户：唯一 active 成员且 owner → 为该租户所有 active file 加 `file.deleted` outbox 消息并删除 tenant（级联 files/usage/audit/ai/sample）；有其他 active owner 或调用者为 admin/member → 只删 membership 并写审计 `member.account_deleted`；共享租户最后 active owner 但仍有其他 active 成员 → 409 `{ code:'TENANT_TRANSFER_REQUIRED', resource: tenantId }` 回滚；头像加 `user.objects.deleted` outbox（`FileDeletedHandler` consumer `users-objects-cleanup`）+ 删除 users 行（refresh_tokens 无 FK，提交后必须 `tokenService.revokeAll`）；可选 `AppleTokenRevoker`（配置 `APPLE_TEAM_ID`/`APPLE_KEY_ID`/`APPLE_PRIVATE_KEY` 三者同时存在才启用，ES256 client_secret 换 authorizationCode → revoke，失败只记日志不阻塞删除）。`account.e2e-spec.ts` 覆盖导出可下载、共享租户 409→升 owner→退出、个人租户级联 + vi.waitFor disk 对象清理、非 owner 退租户。
- **管理端洞察（`modules/admin-insights`，P5）**：契约 `packages/contracts/src/admin-insights.ts`；`AdminInsightsController`（`AdminAuthGuard`，模块导入 `PlatformAdminModule`）提供 `GET /admin/files`（`files` join `tenants` + left join `users`，筛选 `search`（租户名/slug/purpose/上传者昵称）/`tenantId`/`purpose`/`visibility`/`status`，倒序分页；`summary` 为全局统计：`activeCount`、`activeBytes`、`deletedCount`、`tenantsWithActiveFiles`，用 `count(*) FILTER` / `count(DISTINCT tenant_id) FILTER`）、`GET /admin/audit-logs`（`audit_events` join `tenants`，支持 `tenantId`/`actorType`/`action` ilike，复用 `toAuditEvent` 并附 `tenantName`）、`GET /admin/events`（直接查 `nest_outbox.messages/dead_letters/inbox`，返回 summary + 最近待投递消息/死信，时间戳 bigint 毫秒转 ISO）。Web 端：`admin-files-panel.svelte`、`admin-audit-panel.svelte`（helper 在 `src/lib/admin-insights.ts`），dashboard 改为侧栏分区（运营概览/租户与用户/AI 网关/文件存储/审计与事件，`?tab=` 驱动），原 `CONSOLE_PLACEHOLDER_SECTIONS` 占位模块已删除；`admin-insights.e2e-spec.ts` 覆盖鉴权、文件筛选与摘要、审计筛选、outbox 概况。
- **e2e**：`test/*.e2e-spec.ts`（admin / tenant-auth / files / sample / members / entitlements / ai / account）启动前用 Drizzle migrate；tenant 域 e2e 用 `app.overrideProvider(AppleIdTokenVerifier)` stub；每个 spec 内联的 `TABLES` 数组须包含 `public.audit_events`（不要包含 `public.plans`，TRUNCATE `tenants ... CASCADE` 会一并清掉权益子表）。`entitlements.e2e-spec.ts` 直接 `app.get(EntitlementService).assertAllowed(...)` 验证配额并将 `tenant_usage`/`ai_usage_counters` 写入断言用量（`QUOTA_EXCEEDED` HTTP 信封由 `http-exception.filter.spec.ts` 覆盖）。`members.e2e-spec.ts` 直接插 user 并用 `app.get(TokenService).issue()` 签发 token（SIWA 路由 `@Throttle` 为 10 次/分钟，单 IP 不够用），并含 10 租户并发降级/对抗用例。`ai.e2e-spec.ts` 在 compile 前先 TRUNCATE + 插入 baseline provider/feature（注册表只在启动时读 DB），再用 `overrideModels` 覆盖 `default`、`receipt_parse`、`medical_episode_group` 三个模型为同一 `FakeModel`；`beforeEach` 会 TRUNCATE 并重新 seed baseline（模型仍在内存里），raw pg 的 `calls`/token（bigint）需 `Number(...)` 后再断言。`files.e2e-spec.ts` 同样直接签发 token，`TABLES` 含 `public.files`；用 100 字节配额覆写验证上传 413、删除释放与 outbox 清理对象（`vi.waitFor` 轮询 `disk.exists`）、签名 URL 过期 403（`expiresIn: '1s'` 后等 1.1s）、跨租户 404、公开文件删后 404、HEIC/415 白名单、游标分页与 `reconcileStorageUsage()` 漂移修复；新测试在 `test/setup-env.ts` 已设 `FILE_SIGNING_SECRET`（≥32 字节）。`billing.e2e-spec.ts` 用 `test/helpers/apple-test-jws.ts` 运行时 openssl 生成临时证书链（不入库私钥），在 `beforeAll` `compile()` 前把测试根证书写入 `process.env.APPLE_ROOT_CA_PEM` 后真实验签全链路，并用 `TokenService.issue()` 签发 token；新表有 FK 指向 `tenants`，`TABLES` 清理列表已加入 `apple_subscription_notifications` / `apple_subscriptions`（TRUNCATE CASCADE 也会级联清理，显式列出更清晰）。
- **test:tenant-auth / test:members 的租户路由**：`/tenants/:tenantId/...` 需要在登录后 `POST /tenants`；新增租户域 e2e 先建租户再访问（或直接 SQL 插 membership）。

## 前端（apps/web）约定

- SvelteKit 3（注意与 SvelteKit 2 差异）：
  - `Handle` 类型来自 `@sveltejs/kit/hooks`。
  - 环境变量用 `src/env.ts` + `defineEnvVars()`（`@sveltejs/kit/env`），服务端通过 `$app/env/private` 读取。
  - 导航必须用 `resolve()`（`$app/paths`）并传入带路由组的类型化路由 ID（如 `resolve('/(admin-auth)/login')`、`resolve('/(admin)/dashboard')`）；运行时拼接 query 等确需偏离的地方加定向注释说明。
  - SvelteKit 配置在 `vite.config.js` 的 `sveltekit({ adapter, ... })`，不要新增 `svelte.config.js`（SvelteKit 3 会报错）。
- 路由：仅 `/(admin-auth)/login`（平台管理员邮箱密码登录）与 `/(admin)/dashboard`（管理台，侧栏/移动端横向导航，分区通过 `?tab=` 驱动以支持刷新与前进后退：运营概览/租户与用户/AI 网关/文件存储/审计与事件，常量与解析在 `src/lib/admin-console.ts`）；`/` 重定向到 `/(admin)/dashboard`。运营概览 `AdminOverview` 并行取 health/tenants/users/files/events 真实指标（`Promise.allSettled` 局部降级），租户列表与详情改为上下两张卡片展示成员、用量进度条、改套餐与配额覆写表单（`admin-tenants-panel.svelte`；格式化/校验 helper 在 `src/lib/entitlements.ts`，有单测）。管理台共享组件：`admin-panel-header`、`admin-search-form`、`admin-pagination`、`admin-error-state`、`admin-empty-state`、`admin-usage-bar`；`AdminFilesPanel`/`AdminAuditPanel` 见 `modules/admin-insights` 条目；没有未接接口的占位卡片。
- `#lib` 别名：`#lib/* -> ./src/lib/*`。TS 导入带 `.js`/`.svelte` 扩展名（目录组件用 `/index.js`）。
- API 调用：浏览器端统一走 `src/lib/api/client.ts`（无 credentials，`Authorization: Bearer` 携带平台管理员 token，存于 `sessionStorage` 的 `admin_access_token`）；类型优先从 `#lib/api/types.js`（re-export `@starter/contracts`）。
- UI：`src/lib/components/ui/**` 为 shadcn-svelte nova 风格组件；保持显式 `Props` 类型（避免 `no-unsafe-*`）。
- Svelte 5 一律 runes（`$props/$state/$derived/$effect`）。
- 测试：Vitest `expect.requireAssertions: true`；避免无 await 的 async mock（用 `Promise.resolve(...)`）。

## 变更后回归

- 至少：`pnpm check && pnpm lint && pnpm test && pnpm build`。
- 涉及 DB/认证/文件/outbox/租户：再跑 API e2e（test DB）；改 `modules/tenants` 时重点看 `test/members.e2e-spec.ts` 的并发 owner 用例。
