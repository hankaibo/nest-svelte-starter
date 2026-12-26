# nest-svelte-starter

一个可以直接开工的全栈脚手架：**NestJS 12（batteries-included）** 作为后端、**SvelteKit 3 + Svelte 5（Runes）+ shadcn-svelte（nova 风格）+ Tailwind CSS 4** 作为前端、PostgreSQL 作为数据库。当前目标是 **iOS-first、在线优先** 的 SaaS 脚手架：iOS 终端用户通过 **Sign in with Apple** 登录，Web 只提供**开发者后台管理台**（平台管理员）。

灵感来自 Trilon 的文章 [Why NestJS is becoming batteries-included](https://trilon.io/blog/why-nestjs-is-becoming-batteries-included)：直接采用官方新发布的一等公民包（`@nestjs/authentication`、`@nestjs/outbox`）。

## 技术栈

| 层 | 选型 |
| --- | --- |
| 后端框架 | NestJS 12 · Express · TypeScript（ESM + NodeNext） |
| 认证 | 双认证域（两套独立 JWT，无全局 auth guard）：租户域 `@nestjs/authentication`（Apple JWKS 校验），平台管理员域独立 `AdminAuthGuard` |
| 数据 | Drizzle ORM + PostgreSQL（`drizzle-kit` 迁移） |
| 校验/契约 | Zod（API 输入校验 + `packages/contracts` 共享契约） |
| 事务性消息 | `@nestjs/outbox` + PostgreSQL outbox store（`schema: nest_outbox`） |
| 存储 | 官方 `@nestjs/storage`：本地 `LocalDisk` / 阿里云 OSS（`S3Disk` S3 兼容）+ CDN |
| 可观测性 | `nestjs-pino`（脱敏）、`/api/v1/health`（DB 异常返回 503）、Swagger `/docs`（非 prod/test，请求体 schema 由共享 Zod 契约生成） |
| 前端框架 | SvelteKit 3 · Svelte 5（全量 Runes）· Vite 8 |
| UI | Tailwind CSS 4 · shadcn-svelte（nova 风格，组件已复制进仓库）· bits-ui · `@lucide/svelte` · `mode-watcher` · `svelte-sonner` |
| 部署形态 | 前端 Cloudflare；后端单台阿里云 ECS + PM2 + PostgreSQL（单实例，无 Redis/无付费依赖） |
| 测试 | Vitest（前后端）· Supertest（API e2e，独立测试数据库） |

## 目录结构

```
nest-svelte-starter/
├── apps/
│   ├── api/                      # NestJS 后端（默认 3000）
│   │   ├── src/
│   │   │   ├── main.ts / bootstrap.ts
│   │   │   ├── app.module.ts
│   │   │   ├── core/
│   │   │   │   ├── config/       # Zod 环境变量/配置 fail-fast
│   │   │   │   ├── database/     # Drizzle schema、db client、迁移入口
│   │   │   │   ├── storage/      # local / Aliyun OSS+CDN 存储抽象
│   │   │   │   └── health/
│   │   │   ├── modules/
│   │   │   │   ├── platform-admin/ # 平台管理员：JWT 签发/验证 + 管理员鉴权守卫
│   │   │   │   ├── admin-management/ # 管理员：租户/用户列表、详情、启停
│   │   │   │   ├── entitlements/ # 租户套餐、配额覆写、用量（租户域 + 管理端接口）
│   │   │   │   ├── billing/    # Apple 内购订阅：JWS 验签、ASSN V2 回调、状态机与套餐同步、定时对账
│   │   │   │   ├── tenant-auth/ # Apple identityToken 校验 + 身份 JWT + 刷新令牌
│   │   │   │   ├── tenants/    # 租户 CRUD、成员与角色、TenantGuard / MinRole / CurrentMembership
│   │   │   │   ├── entitlements/ # 套餐(plans)、配额覆写、用量查询与 EntitlementService.assertAllowed
│   │   │   │   ├── audit/      # 审计写入 helper（同事务）+ 审计读取接口
│   │   │   │   ├── sync/       # 通用增量同步：变更流拉取、幂等推送、资源处理器注册
│   │   │   │   ├── sample/     # 示例资源：/sample-items + outbox + 导出贡献者 + 同步资源
│   │   │   │   ├── files/      # 租户文件上传/签名 URL/配额/头像
│   │   │   │   └── users/      # 用户仓储与 SessionUser 映射
│   │   └── test/               # e2e 测试（14 个 *.e2e-spec.ts，含路由守卫覆盖与 OpenAPI 契约；清单与运行前提见下文「测试」）
│   └── web/                      # SvelteKit 前端（默认 5173）
│       └── src/
│           ├── routes/
│           │   ├── (admin-auth)/login   # 平台管理员邮箱密码登录
│           │   └── (admin)/dashboard   # 管理台
│           └── lib/
│               ├── api/          # fetch 封装、admin token 管理、契约类型
│               └── components/   # 管理台组件 + ui/（shadcn-svelte）
├── packages/
│   └── contracts/                # Zod 共享契约（API/Web 共用）
├── ecosystem.config.cjs          # PM2 单机部署配置
├── .env.example
└── pnpm-workspace.yaml
```

## 快速开始

前置要求：**Node.js ≥ 24**（开发使用 26）、**pnpm ≥ 12.30.1**、可访问的 PostgreSQL。

```bash
pnpm install
cp .env.example .env

# 编辑 .env：至少填好 DATABASE_URL、AUTH_JWT_SECRET、ADMIN_JWT_SECRET、APPLE_CLIENT_IDS
# 生成密钥：openssl rand -base64 32
# 运行 pnpm db:seed 前必须显式设置 SEED_ADMIN_PASSWORD（≥12 位，含大小写/数字/符号；seed 不打印密码）
# 生产环境必须设置 WEB_ORIGINS、（local 存储时）STORAGE_PUBLIC_BASE_URL、FILE_SIGNING_SECRET（≥32 字节）
# 生产环境还必须设置 AI_KEY_ENCRYPTION_SECRET（openssl rand -base64 32，32 字节，用于加密 AI 供应商 API Key）
# 密钥轮换注意：dev/test 未单独配置 FILE_SIGNING_SECRET / AI_KEY_ENCRYPTION_SECRET 时会从 AUTH_JWT_SECRET 派生，
# 轮换 AUTH_JWT_SECRET 会同时废掉已有签名 URL 与已加密的 AI 供应商 Key；生产请为两者配置独立密钥。

pnpm db:migrate
pnpm db:seed    # 可选：创建本地开发种子数据（幂等；需要强 SEED_ADMIN_PASSWORD）
pnpm db:reset   # 可选：清空本地业务/outbox 数据并补齐迁移（保留迁移记录）
pnpm dev        # 同时启动 API（:3000）和 Web（:5173）
```

打开 <http://localhost:5173> → 管理台。开发环境 seed 使用 `SEED_ADMIN_EMAIL`（默认 `admin@example.com`）与显式设置的 `SEED_ADMIN_PASSWORD` 创建平台管理员，**不提供默认密码、不在日志打印密码**；已有管理员不会被 seed 重置密码。首次 Sign in with Apple 只创建用户身份，租户由 `POST /tenants` 显式创建（seed 会预置一个 demo 租户、demo Apple subject 及 owner membership，仅用于本地测试）。

### 端口与入口

| 地址 | 说明 |
| --- | --- |
| <http://localhost:5173> | SvelteKit 前端（开发态 Vite 代理 `/api` 到 3000） |
| <http://localhost:3000/api/v1> | REST API 基址 |
| <http://localhost:3000/docs> | Swagger（非 production / test 环境启用；请求体 schema 直接取自 `packages/contracts` 的 Zod 契约） |
| <http://localhost:3000/api/v1/health> | 健康检查（DB 不可用时返回 503） |

## 端点一览

全局前缀 `/api`，URI version v1；认证失败统一返回 401；跨租户访问返回 404。

**平台管理员（Bearer 平台管理员 JWT，`POST /admin/auth/sign-in` 返回 `{ accessToken, user }`）**

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/v1/admin/auth/sign-in` | 邮箱 + 密码登录；未知邮箱/错误密码/禁用均返回统一 401（不泄露账号存在或锁定状态）。连续失败 5 次仍会记录 15 分钟锁定窗口，但锁定期内输入正确密码可正常登录并清除失败状态 |
| GET | `/api/v1/admin/auth/me` | 当前管理员 |
| POST | `/api/v1/admin/auth/change-password` | 修改当前管理员密码并返回新 token；旧 token 立即失效（`{ currentPassword, newPassword }`，新密码需 ≥12 位且含大小写/数字/符号） |
| GET | `/api/v1/admin/admins` | 平台管理员列表（需 **superadmin**，否则 403 `ADMIN_FORBIDDEN`） |
| POST | `/api/v1/admin/admins` | 创建管理员（需 **superadmin**；`email`、强 `password`、可选 `displayName`，新管理员固定为 `admin` 角色）；写 `platform_audit_events` |
| PATCH | `/api/v1/admin/admins/:id/status` | 启用/禁用管理员（需 **superadmin**；`{ disabled }`）；事务内加治理锁 + 平台审计；不能禁用自己，且至少保留 1 个 active superadmin；禁用/改密会递增 `tokenVersion`，已签发 JWT 立即失效 |
| POST | `/api/v1/admin/admins/:id/reset-password` | 重置其他管理员密码（需 **superadmin**；强密码；不能重置自己），同时撤销其已签发 JWT，写平台审计 |
| GET | `/api/v1/admin/admins/audit-events` | 最近平台治理审计事件（需 **superadmin**；`?limit=1..100`，默认 50，带操作者/目标管理员邮箱与显示名） |

管理员角色仅有 `superadmin`（可在 Web 管理台创建/启停/重置管理员）与 `admin`。角色不写入 JWT，每次请求由数据库行实时判定；`/admin/admins/*` 全部要求 active superadmin。创建/启停/重置/改密写入 `platform_audit_events`（动作 `platform_admin.created/enabled/disabled/password_reset/password_changed`），superadmin 可在「管理员与密码」页查看最近治理审计；禁止自禁用、禁止通过治理接口重置自己密码（使用改密接口），并通过事务内治理锁保证并发互相禁用不会出现 0 个 active superadmin。Web 管理台侧栏新增「管理员与密码」分区，所有管理员可修改自己的密码，superadmin 可管理管理员账号。
| GET | `/api/v1/admin/health` | 平台健康（复用 HealthService） |
| GET | `/api/v1/admin/tenants` | 租户列表（分页 `page/limit/search`） |
| GET | `/api/v1/admin/tenants/:id` | 租户详情（含成员） |
| PATCH | `/api/v1/admin/tenants/:id/status` | 启用/禁用租户（禁用会撤销成员 refresh token 家族） |
| GET | `/api/v1/admin/users` | 租户用户列表（分页 `page/limit/search`，按 displayName 搜索） |
| GET | `/api/v1/admin/users/:id` | 用户详情（含 Apple identities 与所属租户） |
| PATCH | `/api/v1/admin/users/:id/status` | 启用/禁用用户（禁用会撤销 refresh token 家族） |
| GET | `/api/v1/admin/plans` | 全部套餐及其 `limits`（内置 free/pro/max 按固定顺序） |
| GET | `/api/v1/admin/tenants/:id/entitlements` | 租户有效权益：`{ plan, limits, overrides }`（套餐叠加未过期覆写） |
| PUT | `/api/v1/admin/tenants/:id/plan` | `{ plan }` 改套餐（同时将 `planSource` 置为 `manual`）；未知/停用套餐 422；审计 `tenant.plan_changed`（`actorType: platform_admin`） |
| GET | `/api/v1/admin/tenants/:id/subscription` | 只读查看租户 Apple 订阅链（`subscriptions`）、当前套餐与 `planSource` |
| PUT | `/api/v1/admin/tenants/:id/quota-overrides` | `{ overrides: [{ key, value, note?, expiresAt? }] }` 整体替换覆写（`[]` 清空）；审计 `tenant.quota_overrides_replaced` |
| GET | `/api/v1/admin/tenants/:id/usage` | 租户存储与本月 AI 用量 |
| GET/POST | `/api/v1/admin/ai-providers` | AI 供应商列表（Key 只返回末四位 `apiKeyLast4`）/ 新建（`{ name, kind?, baseUrl, apiKey, enabled? }`，`kind` 目前仅 `openai-compatible`） |
| PATCH | `/api/v1/admin/ai-providers/:id` | 改名称/Base URL/轮换 `apiKey`/启停；Key 重新 AES-256-GCM 加密，永不回显 |
| POST | `/api/v1/admin/ai-providers/:id/test` | 用该供应商（或 body.model）做一次最小生成测试；成功 `{ ok, provider, model, latencyMs, usage }`，失败统一 502 `AI_PROVIDER_TEST_FAILED`（不透传供应商原始错误） |
| GET | `/api/v1/admin/ai-features` | 功能路由列表（`code` → 供应商 + 模型 + `maxOutputTokens` + `timeoutMs` + `enabled`） |
| PUT | `/api/v1/admin/ai-features/:code` | 新建/覆盖功能路由（`{ providerId, model, maxOutputTokens?, timeoutMs?, enabled? }`）；`code` 须匹配 `^[a-z0-9][a-z0-9_-]{0,59}$`（内置占位 `default`） |
| GET | `/api/v1/admin/files` | 跨租户文件元数据列表：`page`/`limit`/`search`/`tenantId`/`purpose`/`visibility`/`status`；响应含全局 `summary`（`activeCount`、`activeBytes`、`deletedCount`、`tenantsWithActiveFiles`） |
| GET | `/api/v1/admin/audit-logs` | 跨租户审计日志：`page`/`limit`/`tenantId`/`action`（模糊）/`actorType`，每条附 `tenantName` |
| GET | `/api/v1/admin/events` | Outbox 概况（`limit` 1–100，默认 20）：`summary`（`pendingMessages`、`retryingMessages`、`deadLetters`、`inboxProcessed`）、最近 `pending` 消息与 `deadLetters` |

**身份（Sign in with Apple，Bearer 租户 JWT，`POST /tenant/auth/apple` 以 `{ identityToken }` 换取 token）**

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/v1/tenant/auth/apple` | Apple identityToken 换取 accessToken / refreshToken / user（只建 users + user_identities，不建租户；`user` 不含 `tenantId`/`role`） |
| POST | `/api/v1/tenant/auth/token/refresh` | 刷新令牌轮换（旧 token 作废，重放旧 token 返回 401 并撤销家族） |
| POST | `/api/v1/tenant/auth/token/revoke` | 撤销 refresh token |
| GET | `/api/v1/tenant/auth/me` | 当前登录用户（仅身份字段） |
| PATCH | `/api/v1/tenant/auth/me` | 更新 displayName |

租户 JWT 只携带身份 `sub`，**不写租户/角色 claim**：访问 `/tenants/:tenantId/...` 时 `TenantGuard` 每请求查 `memberships` + `tenants`（两者均 `status = 'active'`），因此角色变更/移除/禁用下一次请求即生效，无需重新登录。

**租户与成员（Bearer 租户 JWT；除 `POST /tenants` 外均为 `/tenants/:tenantId/...` 路径）**

| 方法 | 路径 | 角色要求 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/v1/tenants` | 登录 | 我加入的 active 租户 `{ id, name, slug, kind, role, joinedAt }[]`；`kind` 为 `personal` 或 `team` |
| POST | `/api/v1/tenants` | 登录 | `{ name }` → 201，创建 `kind = 'team'` 的团队租户；同一事务建 tenant + owner membership + 审计 `tenant.created` |
| POST | `/api/v1/tenants/personal` | 登录 | 幂等获取/开通调用者的个人租户（`kind = 'personal'`，调用者为 owner）；并发调用通过锁用户行串行化，只创建一个 |
| PATCH | `/api/v1/tenants/:tenantId` | owner | 改名；审计 `tenant.renamed` |
| GET | `/api/v1/tenants/:tenantId/members` | member | active 成员列表 |
| PATCH | `/api/v1/tenants/:tenantId/members/:userId` | admin | `{ role }`；admin 只能管理 admin/member，owner 才能授予/管理 owner；审计 `member.role_changed` |
| DELETE | `/api/v1/tenants/:tenantId/members/:userId` | admin | 204；审计 `member.removed` |
| GET | `/api/v1/tenants/:tenantId/audit-events` | admin | `?limit=1..100`（默认 50），倒序，仅 SELECT |
| GET | `/api/v1/tenants/:tenantId/usage` | member | 当前套餐的限额与本计费月用量 `{ plan, periodEnd, storage, ai }` |

- 非成员 / membership 或 tenant 非 active / 非法 uuid 的 `tenantId` → 404 `Tenant not found`；角色不足 → 403 `Requires the <role> role`。
- 至少保留 1 个 active owner：last-owner 降级/移除返回 409 `Tenant must keep at least one owner`；并发操作通过 `SELECT ... FOR UPDATE` 锁租户行 + 条件 UPDATE/DELETE 串行化。
- `audit_events` append-only：只在业务写入成功的同一事务内追加，被拒请求（404/403/409）不写。
- 成员移除**不**撤销其 refresh token（身份仍有效，只是失去该租户访问）；平台管理员禁用用户时才 `revokeAll`。
- 成员“加入”入口（邀请码 / 后台加成员）尚未在本阶段实现，为 danna 扩展包预留 `POST /tenants/:tenantId/members`。
- 审计 `actorType`：`user`（`actor_id` = `users.id`）、`platform_admin`（`actor_id` = `platform_admins.id`，管理端操作）或 `system`（`actor_id` = `null`，Apple 回调 / 定时对账自动触发）；`actor_id` 为多态 uuid，不加外键。

**套餐、配额与用量（P1 权益内核）**

- 三张表分离：`plans`（`code` 主键，`limits` jsonb）→ `tenant_quota_overrides`（`tenant_id` + `key` 唯一，可带 `note`/`expires_at`）→ 用量账本 `tenant_usage`（存储字节）与 `ai_usage_counters`（按 `tenant_id`/`period=YYYY-MM`/`feature`，`feature='*'` 为租户合计）。`tenants.plan` 外键引用 `plans.code`，默认 `free`。
- 内置套餐（代码定义于 `packages/contracts/src/entitlements.ts` 的 `PLAN_LIMITS`，迁移 `0002` 预先插入默认行，API 启动与 `db:seed` 会 upsert 同步）：

| 套餐 | storageBytes | aiMonthlyTokens | aiMonthlyCalls | storesMax | membersMax |
| --- | --- | --- | --- | --- | --- |
| free | 200 MiB | 50,000 | 200 | 1 | 5 |
| pro | 20 GiB | 2,000,000 | 2,000 | 5 | 30 |
| max | 200 GiB | 20,000,000 | 20,000 | 不限（`null`） | 不限（`null`） |

- 有效限额 = `plan.limits` 叠加**未过期**的租户覆写（键集合 `storageBytes`/`aiMonthlyTokens`/`aiMonthlyCalls`/`storesMax`/`membersMax`）；`expires_at` 过期的覆写自动失效并回落到套餐默认。
- `EntitlementService`：`getEntitlements(tenantId)` / `getLimits(tenantId)` / `getUsage(tenantId)` / `assertAllowed(tenantId, need)`。超限抛 `ForbiddenException`，异常过滤器原样透传 `{ statusCode: 403, message, code: 'QUOTA_EXCEEDED', resource }`（`resource` ∈ `storage`/`aiTokens`/`aiCalls`/`stores`/`members`）。
- `assertAllowed` 的 `need`：`{ kind:'storage', addBytes }`（`addBytes <= 0` 永远放行，降级后仍可删除）、`{ kind:'aiTokens', tokens }`、`{ kind:'aiCalls', calls? }`（默认 1）、`{ kind:'members', additional? }`（默认 1，统计 active membership）、`{ kind:'stores', current, additional? }`（P1 尚无 `stores` 表，调用方传当前数量；Part B 接入）。
- 降级/覆写降低限额**不删数据、不改账本**：旧数据可读，只阻止新增；`GET /tenants/:tenantId/usage` 在超限时仍返回真实 `usedBytes`/`tokens`（可大于 `limit`）。
- 用量账本：`tenant_usage.storage_bytes` 由 P2 文件模块在业务事务内维护（删除释放，每日 03:00 重算修复漂移）；`ai_usage_counters` 由 P3 AI 网关维护（`period` 为 UTC 自然月 `YYYY-MM`，`periodEnd` 为下月 1 日 00:00 UTC，每次调用同时累加 `feature` 行与 `'*'` 租户合计行）。

**苹果内购订阅（Apple IAP 自动续期订阅，StoreKit 2 + App Store Server Notifications V2）**

用户付给 Apple 只完成扣款；租户套餐 `tenants.plan` 的开通、续费、宽限、降级与退款回收由后端根据**验签通过的 Apple JWS** 与状态机决定，绝不采信客户端自报的「已付款」或 `productId` / `originalTransactionId`。

| 方法 | 路径 | 鉴权 / 角色 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/v1/billing/products` | 租户 JWT（登录） | 当前配置的 `productId → planCode` 映射列表 |
| GET | `/api/v1/tenants/:tenantId/billing/subscription` | 租户 JWT，member+ | `{ subscription, subscriptions, plan, planSource }` |
| POST | `/api/v1/tenants/:tenantId/billing/apple/sync` | 租户 JWT，**owner**（限流 30 次/分） | body `{ receipt }` 传 StoreKit 2 `transaction.jwsRepresentation`；本地验签 + 可选 Server API 状态复核 + 绑定租户 + 更新 `tenants.plan` |
| POST | `/api/v1/tenants/:tenantId/billing/apple/restore` | 租户 JWT，**owner**（限流 20 次/分） | body `{ receipt }`（iOS `AppStore.sync()` 后的 current entitlement JWS）；返回 `{ restored, subscription, plan, planSource }`，`restored` 表示当前是否享有付费权益 |
| POST | `/api/v1/billing/apple/notifications` | **公开**（`@Public()`，限流 300 次/分；安全性完全依赖 JWS 验签） | App Store Server Notifications V2 回调，验签 + `notificationUUID` 去重 + `signedDate` 乱序保护 |

核心规则：

- **商品映射**：`APPLE_PRODUCT_PLAN_MAP` JSON（如 `{"com.example.pro.monthly":"pro","com.example.pro.yearly":"pro"}`）支持月付/年付等多个 `productId` 映射同一档套餐。未映射的 `productId` 返回 **422 `APPLE_PRODUCT_UNMAPPED`**（绝不静默降级成 `free`）；映射套餐在 `plans` 表中不存在或未启用返回 422 `APPLE_PRODUCT_PLAN_INACTIVE`。
- **JWS 验签（`AppleJwsVerifier`，零第三方依赖，用 `node:crypto`）**：校验 compact JWS `alg === 'ES256'`、`x5c` 证书链有效期（60s 时钟容差）、ES256 P-1363 签名与逐级签发关系；配置了 `APPLE_ROOT_CA_PEM` / `APPLE_ROOT_CA_PATH`（如 Apple 官方 **Apple Root CA - G3** PEM）时钉扎根证书（支持 `x5c` 不含根证书的链），并校验 `bundleId`、环境（`Sandbox` / `Production`；`Xcode` 仅非生产允许）与生产交易 `appAppleId`（若配置 `APPLE_APP_APPLE_ID`）。生产环境开启 IAP 时未配根证书 / `APPLE_BUNDLE_ID` / 非空映射会直接启动失败（fail-fast）；显式 `APPLE_IAP_ENABLED=false` 时接口返回 503 `APPLE_IAP_DISABLED`。
- **绑定与防滥用（`appAccountToken`）**：iOS 购买时通过 StoreKit 选项传 `.appAccountToken(UUID(uuidString: tenantId)!)`。服务端发现收据 `appAccountToken` 非空且不等于当前 `:tenantId` → 422 `APPLE_APP_ACCOUNT_TOKEN_MISMATCH`。一条 `originalTransactionId` 链全局唯一绑定一个租户：若已被其它租户绑定且当前仍授予付费权益（active / grace_period 未到期）→ **409 `APPLE_SUBSCRIPTION_BOUND_TO_OTHER_TENANT`**；只有已过期/已撤销不再授予权益的链才允许被新租户接管（旧租户套餐与审计同步重算）。
- **本地状态机**：`apple_subscriptions` 表（每条订阅链一行，`original_transaction_id` 唯一）记录 `active / grace_period / billing_retry / expired / revoked`、到期时间、宽限截止时间、`autoRenewStatus`、`signedDate` 等。`grantsAccess` 按当前时钟判定：`active` 看 `expiresAt`，`grace_period` 看 `gracePeriodExpiresAt ?? expiresAt`，`billing_retry / expired / revoked` 不授予付费权益。通知去重表 `apple_subscription_notifications` 以 `notificationUUID` 为主键，订阅状态变更、套餐重算、通知去重记录与审计**同一事务提交**。
- **套餐联动与 `planSource`**：`tenants.plan_source` 区分 `default` / `manual` / `apple_iap`。后台 `PUT /admin/tenants/:id/plan` 手动改套餐会把来源置为 `manual`，此后 Apple 过期/退款/欠费只更新订阅表，**绝不覆盖手动套餐**（管理台租户详情有来源徽章与提示）。非 `manual` 时：存在有效 Apple 订阅则取最高档有效套餐设为 `plan` 且 `planSource = 'apple_iap'`（如 `max` 过期回落到仍有效的 `pro`）；全部失效且 `planSource === 'apple_iap'` 时回落 `free` 并把 `planSource` 重置为 `default`。**降级只改权益限额，不删除或截断任何业务数据、文件与用量账本**（沿用 P1「可读可删不可新增」语义）。套餐来源/订阅变化写 `tenant.plan_changed`（`data.source` / `data.trigger` 区分来源）与 `tenant.subscription_updated` 审计。
- **通知时序与重投**：`signedDate` 单调递增新鲜度守卫防止乱序旧通知/重放旧收据回滚状态（过期/退款后的旧收据重放会被拒），`audit_events.actor_type` 新增 `'system'` 记录后台自动触发。首购未知 `originalTransactionId` 的通知（客户端 `/sync` 尚未落库时到达）在 `signedDate` 起 **24h 内返回 HTTP 503 `APPLE_UNKNOWN_SUBSCRIPTION_RETRY` 且不写去重表**，让 Apple 自动重投；超过 24h 仍未见则写 `result = 'unknown_acked'` 后 ACK 200。`TEST` 通知无交易载荷，直接记录去重并 ACK。
- **定时对账（`BillingReconciliationService`）**：每小时第 17 分执行（`waitForCompletion: true`），可用 `BILLING_RECONCILIATION_ENABLED=false` 关闭。① 本地到期回扫：把 `planSource = 'apple_iap'` 但所有订阅按当前时钟都不再有效的租户回落到 `free`；② 配置了 App Store Server API 凭据 `APPLE_ASC_ISSUER_ID` / `APPLE_ASC_KEY_ID` / `APPLE_ASC_PRIVATE_KEY(_PATH)`（**App Store Connect → 用户与访问 → 集成 → App 内购买项目密钥**，与 SIWA 撤回的 `APPLE_KEY_ID`/`APPLE_PRIVATE_KEY` 相互独立）时，本地签名 ES256 JWT（`aud=appstoreconnect-v1`、`bid`）调用 `Get All Subscription Statuses` 拉取 Apple 权威状态（含 1 active / 2 expired / 3 billing_retry / 4 grace_period / 5 revoked），返回的交易与续期 JWS 仍走完整本地验签；沙盒购买在正式 host 返回 404 且未限定 `APPLE_ENVIRONMENT` 时自动换沙盒 host 重试一次；单笔失败只记 warn 并轮转 `lastVerifiedAt` 继续下一笔。客户端 `sync` 在 Server API 可用时也会顺带做权威状态复核，接口失败仅回退本地 JWS 不阻断用户。

iOS 端接入步骤（StoreKit 2）：

1. 在后台建租户拿到 `tenantId` 后购买：传入 `purchaseOptions: [.appAccountToken(UUID(uuidString: tenantId)!)]`。
2. 购买成功及监听 `Transaction.updates` 收到交易时，取 `transaction.jwsRepresentation`（compact JWS，**不要**把 `jsonRepresentation` 自行 base64）POST 到 `/api/v1/tenants/{tenantId}/billing/apple/sync`（body `{ "receipt": jws }`），后端确认后再 `await transaction.finish()`。前端直接复用响应里的 `plan` 或重新拉取 `GET /tenants/{tenantId}/usage` 刷新权益 UI。
3. 「恢复购买」按钮：先 `try await AppStore.sync()`，遍历 `Transaction.currentEntitlements` 逐条把 `jwsRepresentation` 调 `/apple/restore`（或 `/apple/sync`）；返回 `restored: false` 时提示当前无有效订阅。
4. 在 App Store Connect → App 信息 → **服务器通知** 中把生产与沙盒 URL 都填为 `https://<api-domain>/api/v1/billing/apple/notifications`（沙盒与正式环境可用同一地址，JWS 内 `environment` 会自动区分）。管理订阅跳 `AppStore.showManageSubscriptions(in:)` 或系统订阅页。注销账号前 iOS 端可提示有生效订阅的用户去苹果设置取消续费（后端注销不阻塞，符合 App Store 5.1.1(v)）。

**示例资源（租户域，路径带租户）**

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST/GET | `/api/v1/tenants/:tenantId/sample-items` | 创建 / 列表（分页 `page/limit/search`） |
| GET/PATCH/DELETE | `/api/v1/tenants/:tenantId/sample-items/:id` | 详情 / 更新 / 删除；写入与 outbox 消息（topic `sample.created`）同事务提交，consumer `sample-audit-log` 消费 |

**文件与头像（P2 空间服务）**

- `files` 表存元数据（`purpose`、`visibility = private|public`、`status = active|deleted`、`sizeBytes`、`contentType`、`sha256`、`uploadedBy`），对象 key 为 `tenants/<tenantId>/<visibility>/<uuid>.<ext>`；私有对象不放公开地址。
- 两种上传方式（都按字节签名识别 JPEG/PNG/WebP/HEIC，拒绝 SVG/GIF/PDF/AVIF 与伪造 `Content-Type`）：
  - **API 中转（multipart）**：`POST /tenants/:tenantId/files`，单文件上限 10 MiB（内存缓冲）；配额预检（超限 → **413** `{ statusCode: 413, code: 'QUOTA_EXCEEDED', resource: 'storage' }`）→ 写对象 → 事务内 `SELECT ... FOR UPDATE` 锁租户行复查 `tenant_usage + pending 上传预留`、插 `files`、累加用量；复查失败或事务失败会删除刚写入的对象。
  - **URL 预上传（直传，推荐 iOS 使用）**：先 `POST /tenants/:tenantId/files/upload-intents` 预留配额并拿到指向 staging key 的带签名 `PUT` 地址（LocalDisk 指向 `PUT /api/v1/files/content?...`，OSS 走 S3 原生 presign；TLS 直连，不经过 API 中转）；客户端按返回的 `headers` 原样携带 `Content-Type` 与精确 `Content-Length` 上传对象；再 `POST /tenants/:tenantId/files/upload-intents/:intentId/complete`。确认时先把对象从 staging key **move** 到不可被 presign 覆盖的最终 key（`tenants/<tenantId>/<visibility>/<intentId>.<ext>`，`uploadIntentFinalKey`；并发确认或崩溃恢复时若最终 key 已存在则直接复用），之后的大小校验、首字节类型识别与全量流式 SHA-256 都读取最终 key，因此即使客户端在确认窗口内再次用旧 presign 地址覆盖 staging 对象也不会改变已入账文件。校验通过后在事务内锁租户复查配额、插 `files`（含 `sha256`，key 为最终 key）、累加用量并标记 intent `completed`；配额失败同时清理 staging 与最终对象。单个 intent 有效期 10 分钟、最大 50 MiB；确认接口幂等（重复调用返回同一文件）。过期未完成的 intent 由 `FilesMaintenanceService` 每 10 分钟标记 `expired` 并经 outbox `file.upload_expired`（consumer `files-upload-cleanup`）清理 staging 与最终 key（若已 move），同时释放配额预留。
- 角色：member 只能上传/读取私有文件，且只能删除自己上传的文件；上传 `public` 文件与删除他人文件需 admin+。删除是软删 + 同事务扣减用量 + outbox `file.deleted`（consumer `files-object-cleanup` 异步删除存储对象）。
- 读取：私有文件由 `GET /tenants/:tenantId/files/:id/url` 返回 10 分钟有效的签名 URL（LocalDisk 指向匿名路由 `GET /api/v1/files/content?key=…&expires=…&signature=…`；OSS 走原生 presign）；公开文件返回永久 URL `/api/v1/files/tenants/:tenantId/public/<file>`，该路由回查 DB 只放行 active + public，软删后立即 404。
- LocalDisk 签名配置：`FILE_SIGNING_SECRET`（≥32 字节，local 生产必填；`FILE_SIGNING_SECRET_PREVIOUS` 轮换期间只验不签），`STORAGE_SIGNED_URL_BASE_URL` 默认 `${STORAGE_PUBLIC_BASE_URL}/content`；开发/测试未配密钥时由 `AUTH_JWT_SECRET` 派生。
- 每日 03:00 `FilesMaintenanceService.reconcileStorageUsage()` 按 active `files` 重算 `tenant_usage.storage_bytes` 修复漂移（单测/e2e 可直接调用该方法）。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/v1/tenants/:tenantId/files` | multipart 上传（`file`、`purpose`、`visibility` 默认 `private`）；返回元数据，不含存储 key / URL |
| POST | `/api/v1/tenants/:tenantId/files/upload-intents` | 预上传：`{ purpose, visibility?, contentType, sizeBytes }`；返回 `{ id, upload: { url, method: 'PUT', headers, expiresAt } }`，预留配额 10 分钟 |
| POST | `/api/v1/tenants/:tenantId/files/upload-intents/:intentId/complete` | 校验已直传对象并入账，返回文件元数据；幂等；未收到 409、大小不符 422、字节不符 415、配额不足 413 |
| GET | `/api/v1/tenants/:tenantId/files?purpose=&cursor=&limit=` | 仅 active；按 `(createdAt desc, id desc)` 游标分页，默认 50、上限 100 |
| GET | `/api/v1/tenants/:tenantId/files/:id/url` | `{ url, visibility, expiresAt }`（public 的 `expiresAt` 为 `null`） |
| DELETE | `/api/v1/tenants/:tenantId/files/:id` | 软删（上传者或 admin+），204 并释放配额 |
| GET / PUT | `/api/v1/files/content` | 匿名校验本地签名 URL（GET 下载 / PUT 直传；无效/过期/方法或头不符 → 403；仅 LocalDisk） |
| GET | `/api/v1/files/tenants/:tenantId/public/:filename` | 匿名读取 active 公开文件（`Cross-Origin-Resource-Policy: cross-origin`） |
| GET | `/api/v1/files/:key` | 兼容旧头像的平铺 key（UUID.ext）公开读取；仅当 `users.avatar_key` 仍指向该 key 且用户未禁用时返回，否则 404 |
| POST/DELETE | `/api/v1/users/me/avatar` | 头像上传（2 MiB）/ 移除（独立端点，继续使用旧平铺 key；`users.avatar_key` 仅存 key） |

**AI 网关与用量计量（P3 AI 能力，基于官方 `@nestjs/ai` + `ai` SDK）**

- 业务代码（API 内其他模块）通过 `AiGatewayService` 调用，不直接使用供应商 SDK：
  - `run({ tenantId, userId?, feature, prompt? | messages?, instructions?, schema?, maxOutputTokens?, requestId? })`；带 `schema` 时返回 `{ object, usage, ... }`（`ai.generateObject`），否则返回 `{ text, usage, ... }`（`ai.generateText`）。`feature` 是操作方在管理端配置的功能路由 `code`（如 danna 的 `receipt_parse`、myhospital 的 `medical_episode_group`）。
  - 每次调用顺序：查 `ai_features` + `ai_providers` 是否启用 → 取套餐 + 未过期覆写限额 → `AiGatewayService` 用 `estimateAiInputTokens`（instructions/prompt/messages/结构化 schema 文本按 UTF-8 字节数 / 2 向上取整；这是估算值而非严格上界，结算按实际用量补差）估算输入 token，叠加 `maxOutputTokens ?? 512` 得到本次预留预算 → `AiMeterService.reserveCall` 在事务内 `SELECT ... FOR UPDATE` 锁当月 `feature='*'` 行，原子检查 `aiMonthlyTokens`（已用 ≥ limit 或 已用 + 本次预留 > limit）与 `aiMonthlyCalls`（已用 + 1 > limit），通过则占用 1 次调用、扣留预算并写一条 `status = 'pending'` 的 `ai_usage_events`（带 `reservedTokens` 与 `requestId`）→ 调官方 `AiService` → `reconcileRun` 同事务把该 pending 事件更新为 `ok/error` 并把预留替换为实际 token。输入估算偏差在一次调用在途期间可能造成短暂软超额，但预占串行化、对账补差与超时回收保证不会永久漏账。
- 配额语义：超限抛 `403 { statusCode: 403, message: 'Quota exceeded for aiTokens|aiCalls', code: 'QUOTA_EXCEEDED', resource: 'aiTokens'|'aiCalls' }`，此时**不调用供应商**；事件表记一条 `status = quota_denied`，计数器不变（被拒请求不扣配额）。并发请求在预占阶段串行化，不会同时通过过期快照；成功/失败（`ok`/`error`）都会消耗已预占的 1 次调用，并在对账时按实际用量结算 token（错误调用也会消耗已产生的 token）。
- 不可用/错误映射（响应不泄露供应商原始报错与 Key）：feature 不存在 / feature 或 provider 停用 → 503 `AI_UNAVAILABLE`（不记事件、不调供应商）；功能在 DB 中存在但 API 启动后新增/修改模型或 Key 尚未重新加载 → 503 `AI_UNAVAILABLE`（记 `ai_configuration` 错误事件）；`AiModelError`（供应商报错）→ 503 `AI_MODEL_UNAVAILABLE`（`ai_model_error`）；`AiBudgetExceededError` → 422 `AI_BUDGET_EXCEEDED`；`AiOutputError`（结构化输出不符合 schema）→ 422 `AI_OUTPUT_INVALID`（`ai_output_invalid`）；其他未知错误 → 502 `AI_CALL_FAILED`。
- 计量明细：`ai_usage_events` 每次 `run` 落 1 条（`tenantId`、`userId`、`feature`、`provider`、`model`、`status = pending|ok|error|quota_denied`、`reservedTokens`、`inputTokens/outputTokens/totalTokens`、`latencyMs`、`requestId`、`errorCode`、`createdAt`）。预占与对账都在事务内完成，feature 行与实际 token 由 `INSERT ... ON CONFLICT DO UPDATE` 原子累加。若模型调用后 `reconcileRun` 失败，pending 事件保留；`AiUsageMaintenanceService` 每 10 分钟扫描超过 1 小时仍未结算的 pending 预留，将其标记为 `error`（`reconcile_timeout`）并从 `feature='*'` 行扣回预留 token（feature 行 calls +1），避免残留预占永久占用月度配额或与事件流脱节。
- 官方包用法：`AiModule.forRootAsync` 在启动时把启用的 feature 注册成模型（`models[code]`，默认重试 2 次）；供应商 `apiKey` 用 AES-256-GCM 加密存库（`v1.<iv>.<tag>.<data>` base64url，`AI_KEY_ENCRYPTION_SECRET` 为 32 字节 base64；开发/测试未配时从 `AUTH_JWT_SECRET` 派生），接口只回显 `apiKeyLast4`。模型名、Base URL、API Key、供应商类型在启动时固定，改动后需重启 API；feature 的 `enabled`、`timeoutMs` 与 `maxOutputTokens` 每次调用实时生效。DB 没有任何启用 feature 时注册占位模型 `default`（指向本地不可达地址），保证空库/新环境可启动，网关在查询 feature 时就会拦截，不会真调用它。
- 管理台已提供「AI 能力与模型配置」面板：新增/测试供应商、启停、轮换密钥（只写不读，仅展示末四位）、新增/覆盖功能路由。
- 管理台提供「文件存储」面板（全局容量摘要 + 跨租户文件列表/搜索/状态与可见性筛选/分页）和「审计与事件」面板（审计日志筛选分页 + Outbox 待投递/重试/死信/inbox 概况，可手动刷新）；各面板共用搜索栏、分页、空态、错误重试等管理台组件。

**通用同步（增量拉取 + 幂等推送）**

适合 iOS 离线优先的本地数据同步：每张业务表由 App 自己管理，脚手架只提供变更流、版本号、幂等与冲突检测。

| 方法 | 路径 | 角色要求 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/v1/tenants/:tenantId/sync/changes` | member | 查询 `since`（游标，默认 `0`）、`limit`（1..500，默认 200）、`resources`（逗号分隔）→ `{ cursor, hasMore, changes }`；`changes[]` 含 `seq/resource/recordId/operation(upsert|delete)/version/payload/changedAt`。删除以 `operation=delete, payload=null` 的墓碑保留 |
| POST | `/api/v1/tenants/:tenantId/sync/push` | member | 批量推送（1..100 条），每条含 `idempotencyKey/resource/recordId/operation/payload/baseVersion?`；每条变更在独立事务内执行（不再整批原子）。返回 `results[]`，每项 `status` 为 `applied` / `conflict` / `failed`，`failed` 附带 `errorCode` 与 `errorMessage`；只有未预期的 5xx/DB 错误才抛出整批失败 |

- 三张表：`sync_records`（`(tenant_id, resource, record_id)` 当前 `version`，删除记 `deleted_at`）、`sync_changes`（append-only 变更流，`seq bigserial` 全局游标）、`sync_mutations`（`(tenant_id, idempotency_key)` 缓存 `requestHash` + 推送结果，重试直接返回相同结果且不重复写入）。
- 客户端本地记录使用**客户端生成的 UUID**；新记录可省略 `baseVersion` 或传 `0`（两者等价）。已有记录必须带上次看到的 `version`；省略、传 `0` 或版本不匹配都会返回 `status: 'conflict'` + 服务端当前 `version` 与 `payload`（由资源处理器的 `read` 提供），不写入业务表，由客户端合并后再推。
- 单条隔离语义：相同 `idempotencyKey` 但 `resource/recordId/operation/baseVersion/payload` 不同（`sync_mutations.request_hash` 不一致）、资源未注册、跨租户记录或 handler 返回业务 4xx 时，该条以 HTTP 200 的 `status: 'failed'` 返回（分别如 `SYNC_IDEMPOTENCY_CONFLICT`、`not_found`、`validation_failed`），同批其他合法变更照常提交；不存在的幂等冲突不会抛 409，也不会回滚整批。5xx/数据库等基础设施错误仍抛出并回滚当前条，由客户端重试。客户端应把 `failed` 项隔离（死信/停止自动重试）而不是无限重发整批；iOS `StarterSync` 会将其标记为死信并继续同批其它变更与 pull。
- 锁顺序：push 先按 `sync-idem:<tenant>:<key>` 获取幂等键 advisory lock，再按 `(tenant, resource, recordId)` 获取记录锁；普通 REST 写接口必须**先**在同一事务调用 `SyncRecorder.lockRecord(conn, { tenantId, resource, recordId })`，再写业务行，最后 `SyncRecorder.record(...)` 追加变更（内部复用同一记录锁），避免 REST 与 push 锁顺序相反导致死锁。示例 `SampleService.create` 会预生成记录 UUID，先 `lockRecord` 再插业务行。
- 拉取带 `resources` 过滤时，`cursor` 是最后一条匹配变更的全局 `seq`；若之后复用同一 cursor 期望拉取全部资源，会跳过其他资源。客户端应按“全量游标”与“按资源游标”分开保存。
- App 接入一张业务表：① 在业务模块实现 `SyncResourceHandler`（`resource`、`apply(conn, ctx)`、可选 `read(conn, tenantId, recordId)`），在 `onModuleInit` 里 `SyncRegistry.register(...)`；② 普通 REST 写接口在同一事务内调用 `SyncRecorder.record(tx, { tenantId, resource, recordId, operation, payload, changedBy })`。示例模块的 `sample_item` 已完整接入（`SampleSyncHandler` + `SampleService`），可复制该模式到 danna 的商品/订单、myhospital 的就诊资料等业务表。
- `payload` 是完整资源快照（不是增量 patch）；`changedAt` 为服务端时间。`sync_changes` 目前不自动清理，个人/小团队数据量下可长期保留；若以后需要裁剪，应配合快照接口再引入保留期。

**账号导出与注销（P4 合规）**

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/v1/users/me/export` | 导出当前账号的全部平台数据（`Content-Disposition: attachment; filename="account-export.json"`）：`user`（资料与头像 URL）、`identities`（Apple 身份与邮箱）、`memberships`（含非 active 记录）、`tenants`（仅当前用户为 active 成员且租户 active）：每个租户的 `role`、`usage`（套餐限额 + 存储 / 本月 AI 用量）、`files`（active 文件元数据 + `downloadUrl`；私有文件为 10 分钟签名 URL、公开文件为永久 URL）、`business`（按贡献者 key 聚合的业务数据；脚手架内置 `sampleItems`，业务模块通过 `AccountExportRegistry.register({ key, exportTenant })` 注册自己的导出器，无需改 `AccountService`） |
| DELETE | `/api/v1/users/me` | 204；可选 body `{ authorizationCode? }`。按租户逐个加锁处理：个人租户（调用者是唯一 active 成员且为 owner）直接删除租户及其级联数据，并把 active 文件对象通过 outbox `file.deleted` 异步删除；共享租户若还有其他 active owner，或调用者只是 admin/member，则仅移除成员关系并写审计 `member.account_deleted`；若调用者是共享租户最后一个 active owner 但仍有其他 active 成员 → **409** `{ code: 'TENANT_TRANSFER_REQUIRED', resource: '<tenantId>' }` 且事务回滚（需先在成员管理里把他人升为 owner）。提交后撤销该用户全部 refresh token（`revokeAll`），头像通过 outbox `user.objects.deleted` 异步删除，最后硬删用户（Apple 身份、membership 级联，文件 `uploaded_by` / 业务数据 `created_by` 置空） |

- **Sign in with Apple 撤回**：配置 `APPLE_TEAM_ID`、`APPLE_KEY_ID`、`APPLE_PRIVATE_KEY`（PKCS#8 PEM，可带 `\n` 转义，三项必须同时配置且需 `APPLE_CLIENT_IDS`）后，`DELETE /users/me` 会尽力携带 iOS 最新登录获取的 `authorizationCode` 调用 Apple `/auth/revoke`，但**撤回失败绝不阻塞本地注销**：缺少 code 或未配置凭证只记录警告并继续删除；Apple 返回 `invalid_grant` / `invalid_token`（用户已在系统设置中撤销授权或 code 已过期）视为已撤回；超时、网络错误、429/5xx 等临时失败会在删除事务内把加密后的凭证（`AiKeyCipher`，不透明明文）写入 outbox `apple.revocation.retry`，由 `AppleRevocationRetryHandler` 异步重试（`refresh_token` 直接重试，`authorization_code` 过期后得到 `invalid_grant` 即结束）；其它永久性 Apple 错误记录警告后结束。接口本身在本地注销条件满足时始终返回 204。

## 已实现的功能要点

- 双认证域隔离：tenant token 在 `/admin/*` 返回 401；admin token（不同密钥/iss/aud）访问 tenant 接口同样返回 401（无跨域）。
- 多租户多成员：一个用户可加入多个租户，每个租户内角色为 `owner > admin > member`；token 仅身份、无租户 claim；`TenantGuard` 每请求校验成员关系。
- 租户数据隔离：路径必须带 `/tenants/:tenantId`，`TenantGuard` 校验 active membership + active tenant；repository 层再按 `tenant_id` 过滤；跨租户 404。
- 审计与最后 owner 保护：`audit_events` 与业务变更同事务；并发降级/移除 owner 不会出现 0 个 owner。
- 权益与配额：套餐 + 配额覆写 + 用量账本三张表；`EntitlementService.assertAllowed` 统一抛 `403 QUOTA_EXCEEDED`；降级不删数据、可读可删不可新增。
- Apple 内购订阅（IAP）：StoreKit 2 JWS 本地证书链验签 + 根证书钉扎，`appAccountToken` 绑定租户、防跨租户抢绑；同步 / 恢复 / ASSN V2 通知 / 每小时对账共用一套状态机与套餐重算逻辑；`planSource` 保护管理员手动套餐不被 Apple 过期覆盖；退款/过期降级保留业务数据。
- 空间服务（P2）：租户文件按 `purpose` 分类、软删释放配额、私有文件签名 URL / 公开文件 DB 校验、上传超配额 413、outbox 异步删对象、每日重算修复。
- 个人租户与通用同步：`POST /tenants/personal` 幂等开通个人租户（`kind = personal`）；`SyncModule` 提供增量拉取、删除墓碑、客户端 UUID、幂等推送、`baseVersion` 冲突检测与资源处理器注册；push 逐条独立事务并隔离 `failed` 项，`sample_item` 作为接入示例同时覆盖 REST 写（先 `lockRecord`）与同步推送。
- 可扩展账号导出：业务模块通过 `AccountExportRegistry` 注册导出贡献者，导出结果的 `business` 自动聚合，不需要修改 `AccountService`。
- 契约共享：`packages/contracts` 的 Zod schema 同时被 API 校验和 Web 复用。
- AI 网关（P3）：按 feature 路由到官方 `@nestjs/ai` 模型；租户本月 token/次数配额通过行锁预占保证并发不击穿，调用后按实际用量对账；每次调用写事件并累计 feature/租户合计计数器；供应商 Key 加密存储且只写不读；管理端可管理供应商与功能并测试连通性。
- Web 管理台：登录（邮箱+密码 → `POST /admin/auth/sign-in`）→ 侧栏分区导航（`?tab=` 可刷新/回退）→「运营概览」（平台健康、租户/用户/活跃文件/Outbox 死信真实指标与快捷入口）→「租户与用户」（租户列表 + 独立详情卡片：成员、用量进度条、改套餐、配额覆写、启停；用户列表 + 详情卡片）→「AI 网关」（供应商、密钥轮换、测试、功能路由）→「文件存储」（容量摘要、跨租户文件筛选）→「审计与事件」（审计日志 + Outbox 概况）→「管理员与密码」（修改本人密码；superadmin 可创建/启停/重置其他管理员密码并查看平台治理审计最近记录）；管理能力通过 Bearer token 传递，不依赖 cookie。
- 账号注销与导出（P4）：个人租户随账号删除并异步清理文件对象；共享租户按 owner 情况自动退成员或要求先转移（409）；refresh token 撤销；Apple 撤回失败不阻塞注销，临时失败经 outbox 异步重试（凭证加密存储）；导出含资料、身份、租户、用量、文件签名下载 URL 与业务数据 JSON。
- Drizzle schema + SQL 迁移、seed，以及覆盖 14 个域的 e2e（`admin` / `admin-insights` / `tenant-auth` / `files` / `sample` / `members` / `entitlements` / `ai` / `account` / `billing` / `sync` / `http-guardrails` / `route-guard-coverage` / `openapi-contract`），包含 CSRF 跨域拦截与放行边界、登录 10/min 限流 429 信封、Outbox 过期 inbox/死信清理、`/health` 存活探针、superadmin 权限与平台治理审计、10 租户并发 owner 降级/对抗、全路由认证守卫覆盖与公开路由白名单、Swagger 请求体契约、文件配额 413 与 staging→final 直传及签名 URL 过期、AI 记账/预占对账/配额 403/Key 脱敏/并发计数、账号注销与 Apple 撤回重试、同步单条隔离/DB 约束错误转 `failed`/游标分页/版本冲突/墓碑用例。

## 常用脚本（根目录）

| 命令 | 作用 |
| --- | --- |
| `pnpm dev` | 并行启动 API 与 Web 开发服务 |
| `pnpm dev:api` / `pnpm dev:web` | 单独启动某一端 |
| `pnpm build` | 构建 API 与 Web |
| `pnpm check` | 类型检查（contracts tsc + API tsc + Web svelte-check） |
| `pnpm lint` | API oxlint；Web Prettier check + oxlint |
| `pnpm format` | 两端 Prettier 格式化 |
| `pnpm test` | 单元测试（先构建 contracts，再跑 contracts + API + Web Vitest 单测） |
| `pnpm test:e2e` | API e2e（需 `TEST_DATABASE_URL` 且库名以 `_test` 结尾；**会 TRUNCATE 清空该库业务表**） |
| `pnpm db:generate` | 根据 schema 生成迁移 SQL（读取根目录 `.env`） |
| `pnpm db:migrate` | 应用待执行迁移 |
| `pnpm db:push` | 直接将 schema 同步到数据库（不适合生产迁移流程） |
| `pnpm db:studio` | 打开 Drizzle Studio |
| `pnpm db:seed` | 写入本地开发种子数据（幂等） |
| `pnpm db:reset` | 清空业务表与 outbox 数据表，保留迁移记录并自动补齐迁移；生产环境需 `ALLOW_DB_RESET=true` |

## 测试

```bash
# 单元测试（无需数据库）
pnpm test

# 类型检查（新环境建议先跑，确保 contracts 的 dist 已生成）
pnpm check

# e2e（必须先创建独立测试库）
createdb nest_svelte_starter_test
TEST_DATABASE_URL=postgres://<user>@localhost:5432/nest_svelte_starter_test pnpm --filter api test:e2e
```

> ⚠️ **e2e 会清空数据库**：各 e2e spec 启动前会执行 `migrate` 并对业务表执行 `TRUNCATE ... CASCADE`。`apps/api/test/setup-env.ts` 默认连接 `localhost:5432/nest_svelte_starter_test`，或用 `TEST_DATABASE_URL` 覆盖；防呆保护会**强制要求库名以 `_test` 结尾**（否则启动即报错退出）。**严禁把 `TEST_DATABASE_URL` 指向开发库或生产库**（如 `nest_svelte_starter_dev`）。

- 首次跑测试前若改过 `packages/contracts`，先执行 `pnpm --filter @starter/contracts build`（其 `exports` 指向 `dist/`）。
- API e2e 位于 `apps/api/test/*.e2e-spec.ts`（共 14 个：`admin`、`admin-insights`、`tenant-auth`、`files`、`sample`、`members`、`entitlements`、`ai`、`account`、`billing`、`sync`、`http-guardrails`、`route-guard-coverage`、`openapi-contract`，配置 `fileParallelism: false` 串行执行）。`http-guardrails` 覆盖公共 `/api/v1/health`、CSRF 跨 Origin/`Sec-Fetch-Site` 拒绝与 trusted origin/原生客户端放行、Apple 登录 `@Throttle` 第 11 次返回 429 统一信封、Outbox 过期 inbox/死信清理；健康检查 503 降级 payload 与信封另由 `health.service.spec.ts` 单测覆盖；共享 Zod 契约边界单测在 `packages/contracts/src/contracts.spec.ts`。`route-guard-coverage` 用 `DiscoveryService` 扫描全部 Controller 方法，要求非公开路由命中预期认证/租户/管理员守卫，并显式维护公开路由白名单；`openapi-contract` 验证所有 `@Body` 路由在生成的 Swagger 文档中都有请求体 schema；tenant 域通过 stub Apple verifier 或直接用 `TokenService.issue()` 签发 token 绕过 SIWA 10 次/分钟限流；`files` 验证配额 413/直传 staging→final/签名 URL/重算；`billing` 用 `test/helpers/apple-test-jws.ts` 运行时通过 openssl 生成临时 Root→Intermediate→Leaf 证书链签发真实 ES256 JWS，测试根证书通过 `APPLE_ROOT_CA_PEM` 注入做钉扎验证，仓库不落任何测试私钥。
- Web 单元测试位于 `apps/web/src/**/*.spec.ts`。

## CI

`.github/workflows/ci.yml` 在 GitHub Actions 上执行两类检查：
1. **check-and-unit**：Node 24 + pnpm 安装后构建 contracts，运行 `pnpm check`、`pnpm lint` 与 contracts + API + Web 单元测试（无需数据库）。
2. **api-e2e**：启动临时 `postgres:18` service 容器并指向 `_test` 库名，运行全部 API e2e（每个 spec 自动执行 Drizzle `migrate`，从而验证空库全量迁移链路）。

## 生产部署（推荐：Cloudflare + 单台 ECS）

### 1) API（阿里云 ECS，PM2）

```bash
pnpm install
pnpm --filter api build
pnpm db:migrate

# 以 PM2 启动（单机 fork）
pm2 start ecosystem.config.cjs
pm2 save
```

关键环境变量（见 `.env.example`）：`NODE_ENV=production`、`DATABASE_URL`、`AUTH_JWT_SECRET`、`ADMIN_JWT_SECRET`、`APPLE_CLIENT_IDS`、`WEB_ORIGINS`、`TRUST_PROXY=true`（位于反向代理后时）；local 存储时还需 `STORAGE_PUBLIC_BASE_URL` 与 `FILE_SIGNING_SECRET`（≥32 字节，轮换可用 `FILE_SIGNING_SECRET_PREVIOUS`）。

### 2) Web（Cloudflare）

Web 使用 `@sveltejs/adapter-cloudflare` 构建：

```bash
pnpm --filter web build
```

按你的 Cloudflare Pages/Workers 流程部署 `apps/web`。生产环境后台与接口分属不同子域（如 `https://xxx.mypandora.cn` 与 `https://api-xxx.mypandora.cn`）：后台通过 `PUBLIC_API_BASE=https://api-xxx.mypandora.cn/api/v1` 直连接口（Cloudflare 构建环境变量中配置），API 的 `WEB_ORIGINS` 填后台域名。仓库内的 `hooks.server.ts` `/api` 转发仅用于 Node/preview 场景。

## 约定与扩展

- **新增后端模块**：在 `apps/api/src/modules/<name>` 创建 module/controller/service，并在 `src/core/database/schema/` 增加 Drizzle 表定义后导出到 `schema/index.ts`，再执行 `pnpm db:generate` / `pnpm db:migrate`。
- **共享契约**：请求/响应契约优先放在 `packages/contracts/src/*`，API 用 Zod 校验，Web 复用同一类型。
- **事务性事件**：注入 `Outbox`，在同一 Drizzle 事务内写业务数据并 `outbox.add(tx, ...)`；消费者使用稳定 `consumer` 名称。
- **新增管理台能力**：在 Web 中新增面板组件并接入真实接口，同时把对应分区加入 dashboard 标签页（不要编造数据，也不要保留无接口的假指标卡片）。
- **环境变量**：API 在 `src/core/config` 中集中校验；Web 运行时变量在 `apps/web/src/env.ts` 用 `defineEnvVars` 声明。

## 安全默认值

- 安全响应头（Nest 内置 `app.useSecurityHeaders()`）；Zod 输入校验（全局 `StandardSchemaValidationPipe` 配合 `@Body({ schema })`/`@Query({ schema })`，入参 schema 校验失败返回 400，业务域规则失败仍按领域语义返回 422 等状态码）；生产环境未知错误不返回内部细节，非生产环境返回错误消息便于排查。
- 全局限流 + 认证端点更严格的 `@Throttle`；管理端列表/洞察/AI 配置/管理员治理路由另有 60 次/分钟限流。全局 `AppThrottlerGuard` 对携带有效管理员 Bearer token 的 `/admin/*` 请求按 `admin:<id>` 计数（校验管理员存在、未禁用且 `tokenVersion` 匹配），避免公司 NAT 下多个管理员共享公网 IP 互相挤占额度；未认证请求仍按 IP 限流。
- 双域均默认拒绝未认证请求（tenant 域用 `AuthenticationGuard`，管理员域用 `AdminAuthGuard`）；管理员 JWT 携带 `tv`（`tokenVersion`），禁用/重置/修改密码后旧 token 立即失效。
- 管理员密码创建/重置/修改要求 ≥12 位且包含大小写、数字、符号；连续 5 次登录失败进入 15 分钟锁定窗口，但登录接口对所有失败统一返回 401（不暴露锁定状态），锁定期内正确密码仍可登录并清空失败计数；seed 不提供默认密码且不打印密码，首个管理员为 `superadmin`。
- 密码使用 `@nestjs/authentication` 的哈希策略；会话 / 刷新令牌只存哈希；登出与会话撤销即时生效。
- pino 日志脱敏 `cookie`、`password`、`authorization`、`refreshToken`、`identityToken`、`authorizationCode`、`apiKey`、`receipt`、`signedPayload` 等字段；业务事件日志不记录用户输入正文（如 sample 标题）。
- 旧头像平铺路由回查 active 用户引用后才返回文件（`users.avatar_key` 有普通索引，避免匿名头像访问全表扫描）；Web 同源 `/api` 代理仅允许常规 HTTP 方法、请求体上限 10 MiB、上游超时 30 秒。
- 定时维护任务（outbox 清理、文件过期/用量重算）捕获异常并记录错误日志，不让调度器异常冒泡。

## 备注

- 本仓库当前按“单机、无 Docker 部署、无 Redis/无付费服务”约束做脚手架默认值。
- 根目录不强制固定 npm registry；需要国内镜像时可在本机 pnpm 配置或环境变量中设置（如 `npm_config_registry=https://registry.npmmirror.com`）。
- `APPLE_ENVIRONMENT` 用于 App Store Server API 状态复核，未设置时默认 `production`；本地沙盒联调请显式设为 `sandbox`。
- 历史设计/计划文档索引见 `docs/superpowers/README.md`。
