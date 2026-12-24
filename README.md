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
| 可观测性 | `nestjs-pino`（脱敏）、`/api/v1/health`（DB 异常返回 503）、Swagger `/docs`（非 prod/test） |
| 前端框架 | SvelteKit 3 · Svelte 5（全量 Runes）· Vite 8 |
| UI | Tailwind CSS 4 · shadcn-svelte（nova 风格，组件已复制进仓库）· bits-ui · `@lucide/svelte` · `mode-watcher` · `svelte-sonner` |
| 部署形态 | 前端 Cloudflare；后端单台阿里云 ECS + PM2 + PostgreSQL（单实例，无 Redis/无付费依赖） |
| 测试 | Vitest（前后端）· Supertest（API e2e，独立测试数据库） |

## 目录结构

```
nest-svelte-starter/
├── apps/
│   ├── api/                      # NestJS 后端（默认 4100）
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
│   │   │   │   ├── tenant-auth/ # Apple identityToken 校验 + 身份 JWT + 刷新令牌
│   │   │   │   ├── tenants/    # 租户 CRUD、成员与角色、TenantGuard / MinRole / CurrentMembership
│   │   │   │   ├── entitlements/ # 套餐(plans)、配额覆写、用量查询与 EntitlementService.assertAllowed
│   │   │   │   ├── audit/      # 审计写入 helper（同事务）+ 审计读取接口
│   │   │   │   ├── sample/     # 示例资源：/tenants/:tenantId/sample-items + outbox
│   │   │   │   ├── files/      # 租户文件上传/签名 URL/配额/头像
│   │   │   │   └── users/      # 用户仓储与 SessionUser 映射
│   │   └── test/               # e2e 测试（admin / tenant-auth / files / sample / members / entitlements）
│   └── web/                      # SvelteKit 前端（默认 5180）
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

前置要求：**Node.js ≥ 24**（开发使用 26）、**pnpm ≥ 10**（开发使用 12）、可访问的 PostgreSQL。

```bash
pnpm install
cp .env.example .env

# 编辑 .env：至少填好 DATABASE_URL、AUTH_JWT_SECRET、ADMIN_JWT_SECRET、APPLE_CLIENT_IDS
# 生成密钥：openssl rand -base64 32
# 生产环境必须设置 WEB_ORIGINS 与（local 存储时）STORAGE_PUBLIC_BASE_URL、FILE_SIGNING_SECRET（≥32 字节）

pnpm db:migrate
pnpm db:seed    # 可选：创建本地开发种子数据（幂等）
pnpm db:reset   # 可选：清空本地业务/outbox 数据并补齐迁移（保留迁移记录）
pnpm dev        # 同时启动 API（:4100）和 Web（:5180）
```

打开 <http://localhost:5180> → 管理台。开发环境默认创建平台管理员账号（`SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`，默认 `admin@example.com` / `password123`）；首次 Sign in with Apple 只创建用户身份，租户由 `POST /tenants` 显式创建（seed 会预置一个 demo 租户、demo Apple subject 及 owner membership，仅用于本地测试）。

### 端口与入口

| 地址 | 说明 |
| --- | --- |
| <http://localhost:5180> | SvelteKit 前端（开发态 Vite 代理 `/api` 到 4100） |
| <http://localhost:4100/api/v1> | REST API 基址 |
| <http://localhost:4100/docs> | Swagger（非 production / test 环境启用） |
| <http://localhost:4100/api/v1/health> | 健康检查（DB 不可用时返回 503） |

## 端点一览

全局前缀 `/api`，URI version v1；认证失败统一返回 401；跨租户访问返回 404。

**平台管理员（Bearer 平台管理员 JWT，`POST /admin/auth/sign-in` 返回 `{ accessToken, user }`）**

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/v1/admin/auth/sign-in` | 邮箱 + 密码登录（seed 账号） |
| GET | `/api/v1/admin/auth/me` | 当前管理员 |
| GET | `/api/v1/admin/health` | 平台健康（复用 HealthService） |
| GET | `/api/v1/admin/tenants` | 租户列表（分页 `page/limit/search`） |
| GET | `/api/v1/admin/tenants/:id` | 租户详情（含成员） |
| PATCH | `/api/v1/admin/tenants/:id/status` | 启用/禁用租户（禁用会撤销成员 refresh token 家族） |
| GET | `/api/v1/admin/users` | 租户用户列表（分页 `page/limit/search`，按 displayName 搜索） |
| GET | `/api/v1/admin/users/:id` | 用户详情（含 Apple identities 与所属租户） |
| PATCH | `/api/v1/admin/users/:id/status` | 启用/禁用用户（禁用会撤销 refresh token 家族） |
| GET | `/api/v1/admin/plans` | 全部套餐及其 `limits`（内置 free/pro/max 按固定顺序） |
| GET | `/api/v1/admin/tenants/:id/entitlements` | 租户有效权益：`{ plan, limits, overrides }`（套餐叠加未过期覆写） |
| PUT | `/api/v1/admin/tenants/:id/plan` | `{ plan }` 改套餐；未知/停用套餐 422；审计 `tenant.plan_changed`（`actorType: platform_admin`） |
| PUT | `/api/v1/admin/tenants/:id/quota-overrides` | `{ overrides: [{ key, value, note?, expiresAt? }] }` 整体替换覆写（`[]` 清空）；审计 `tenant.quota_overrides_replaced` |
| GET | `/api/v1/admin/tenants/:id/usage` | 租户存储与本月 AI 用量 |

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
| GET | `/api/v1/tenants` | 登录 | 我加入的 active 租户 `{ id, name, slug, role, joinedAt }[]` |
| POST | `/api/v1/tenants` | 登录 | `{ name }` → 201；同一事务建 tenant + owner membership + 审计 `tenant.created` |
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
- 审计 `actorType`：`user`（`actor_id` = `users.id`）或 `platform_admin`（`actor_id` = `platform_admins.id`，管理端操作）；`actor_id` 为多态 uuid，不再加外键。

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
- 用量账本：`tenant_usage.storage_bytes` 由 P2 文件模块在业务事务内维护（删除释放，每日 03:00 重算修复漂移）；`ai_usage_counters` 留给 P3（`period` 为 UTC 自然月 `YYYY-MM`，`periodEnd` 为下月 1 日 00:00 UTC）。

**示例资源（租户域，路径带租户）**

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST/GET | `/api/v1/tenants/:tenantId/sample-items` | 创建 / 列表（分页 `page/limit/search`） |
| GET/PATCH/DELETE | `/api/v1/tenants/:tenantId/sample-items/:id` | 详情 / 更新 / 删除；写入与 outbox 消息（topic `sample.created`）同事务提交，consumer `sample-audit-log` 消费 |

**文件与头像（P2 空间服务）**

- `files` 表存元数据（`purpose`、`visibility = private|public`、`status = active|deleted`、`sizeBytes`、`contentType`、`sha256`、`uploadedBy`），对象 key 为 `tenants/<tenantId>/<visibility>/<uuid>.<ext>`；私有对象不放公开地址。
- 上传流程：配额预检（超限 → **413** `{ statusCode: 413, code: 'QUOTA_EXCEEDED', resource: 'storage' }`）→ 写对象 → 事务内 `SELECT ... FOR UPDATE` 锁租户行复查 `tenant_usage`、插 `files`、累加用量；复查失败或事务失败会删除刚写入的对象。单文件上限 10 MiB（内存缓冲），按字节签名识别 JPEG/PNG/WebP/HEIC，拒绝 SVG/GIF/PDF/AVIF 与伪造 `Content-Type`。
- 角色：member 只能上传/读取私有文件，且只能删除自己上传的文件；上传 `public` 文件与删除他人文件需 admin+。删除是软删 + 同事务扣减用量 + outbox `file.deleted`（consumer `files-object-cleanup` 异步删除存储对象）。
- 读取：私有文件由 `GET /tenants/:tenantId/files/:id/url` 返回 10 分钟有效的签名 URL（LocalDisk 指向匿名路由 `GET /api/v1/files/content?key=…&expires=…&signature=…`；OSS 走原生 presign）；公开文件返回永久 URL `/api/v1/files/tenants/:tenantId/public/<file>`，该路由回查 DB 只放行 active + public，软删后立即 404。
- LocalDisk 签名配置：`FILE_SIGNING_SECRET`（≥32 字节，local 生产必填；`FILE_SIGNING_SECRET_PREVIOUS` 轮换期间只验不签），`STORAGE_SIGNED_URL_BASE_URL` 默认 `${STORAGE_PUBLIC_BASE_URL}/content`；开发/测试未配密钥时由 `AUTH_JWT_SECRET` 派生。
- 每日 03:00 `FilesMaintenanceService.reconcileStorageUsage()` 按 active `files` 重算 `tenant_usage.storage_bytes` 修复漂移（单测/e2e 可直接调用该方法）。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/v1/tenants/:tenantId/files` | multipart 上传（`file`、`purpose`、`visibility` 默认 `private`）；返回元数据，不含存储 key / URL |
| GET | `/api/v1/tenants/:tenantId/files?purpose=&cursor=&limit=` | 仅 active；按 `(createdAt desc, id desc)` 游标分页，默认 50、上限 100 |
| GET | `/api/v1/tenants/:tenantId/files/:id/url` | `{ url, visibility, expiresAt }`（public 的 `expiresAt` 为 `null`） |
| DELETE | `/api/v1/tenants/:tenantId/files/:id` | 软删（上传者或 admin+），204 并释放配额 |
| GET | `/api/v1/files/content` | 匿名校验本地签名 URL（无效/过期/方法不符 → 403） |
| GET | `/api/v1/files/tenants/:tenantId/public/:filename` | 匿名读取 active 公开文件（`Cross-Origin-Resource-Policy: cross-origin`） |
| GET | `/api/v1/files/:key` | 兼容旧头像的平铺 key（UUID.ext）公开读取 |
| POST/DELETE | `/api/v1/users/me/avatar` | 头像上传（2 MiB）/ 移除（独立端点，继续使用旧平铺 key；`users.avatar_key` 仅存 key） |

管理台已在租户「详情」中展示并编辑套餐、用量与配额覆写；仍未实现的能力（AI 配置、管理员审计日志、文件存储概览）不提供假数据，只在 Web 中以占位卡片标注将需要的接口。

## 已实现的功能要点

- 双认证域隔离：tenant token 在 `/admin/*` 返回 401；admin token（不同密钥/iss/aud）访问 tenant 接口同样返回 401（无跨域）。
- 多租户多成员：一个用户可加入多个租户，每个租户内角色为 `owner > admin > member`；token 仅身份、无租户 claim；`TenantGuard` 每请求校验成员关系。
- 租户数据隔离：路径必须带 `/tenants/:tenantId`，`TenantGuard` 校验 active membership + active tenant；repository 层再按 `tenant_id` 过滤；跨租户 404。
- 审计与最后 owner 保护：`audit_events` 与业务变更同事务；并发降级/移除 owner 不会出现 0 个 owner。
- 权益与配额：套餐 + 配额覆写 + 用量账本三张表；`EntitlementService.assertAllowed` 统一抛 `403 QUOTA_EXCEEDED`；降级不删数据、可读可删不可新增。
- 空间服务（P2）：租户文件按 `purpose` 分类、软删释放配额、私有文件签名 URL / 公开文件 DB 校验、上传超配额 413、outbox 异步删对象、每日重算修复。
- 契约共享：`packages/contracts` 的 Zod schema 同时被 API 校验和 Web 复用。
- Web 管理台：登录（邮箱+密码 → `POST /admin/auth/sign-in`）→ 租户列表/用户列表/详情（成员 + 用量 + 改套餐 + 配额覆写）→ 启停（tenant/user status patch）→ 平台健康卡片；管理能力通过 Bearer token 传递，不依赖 cookie。
- Drizzle schema + SQL 迁移、seed、e2e（admin / tenant-auth / files / sample / members / entitlements，含 10 租户并发 owner 降级/对抗用例、降级与配额覆写用例、文件配额 413/签名 URL 过期/跨租户/重算用例）。

## 常用脚本（根目录）

| 命令 | 作用 |
| --- | --- |
| `pnpm dev` | 并行启动 API 与 Web 开发服务 |
| `pnpm dev:api` / `pnpm dev:web` | 单独启动某一端 |
| `pnpm build` | 构建 API 与 Web |
| `pnpm check` | 类型检查（API tsc + Web svelte-check） |
| `pnpm lint` | API oxlint；Web Prettier check + oxlint |
| `pnpm format` | 两端 Prettier 格式化 |
| `pnpm test` | 单元测试（API + Web） |
| `pnpm test:e2e` | API e2e（需要 `TEST_DATABASE_URL`） |
| `pnpm db:generate` | 根据 schema 生成迁移 SQL（读取根目录 `.env`） |
| `pnpm db:migrate` | 应用待执行迁移 |
| `pnpm db:push` | 直接将 schema 同步到数据库（不适合生产迁移流程） |
| `pnpm db:studio` | 打开 Drizzle Studio |
| `pnpm db:seed` | 写入本地开发种子数据（幂等） |
| `pnpm db:reset` | 清空业务表与 outbox 数据表，保留迁移记录并自动补齐迁移；生产环境需 `ALLOW_DB_RESET=true` |

## 测试

```bash
# 单元测试
pnpm test

# e2e（先准备测试库）
createdb nest_svelte_starter_test
TEST_DATABASE_URL=postgres://<user>@localhost:5432/nest_svelte_starter_test pnpm --filter api test:e2e
```

- API e2e 位于 `apps/api/test/{admin,tenant-auth,files,sample,members,entitlements}.e2e-spec.ts`（tenant 域通过 stub Apple verifier 覆盖；`members` 与 `files` 直接插 user 并用 `TokenService.issue()` 签发 token 以绕过 SIWA 的 10 次/分钟限流；`files` 用 100 字节的 `storageBytes` 覆写验证超配额 413、删除释放、签名 URL 过期 403、跨租户 404 与重算修复）。
- Web 单元测试位于 `apps/web/src/**/*.spec.ts`。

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
- **新增管理台能力**：在 Web 中新增面板组件，并为每个未实现能力只写「将需要的端点」占位卡片（不要编造数据）。
- **环境变量**：API 在 `src/core/config` 中集中校验；Web 运行时变量在 `apps/web/src/env.ts` 用 `defineEnvVars` 声明。

## 安全默认值

- Helmet 安全响应头；Zod 输入校验（统一 422 错误结构）。
- 全局限流 + 认证端点更严格的 `@Throttle`。
- 双域均默认拒绝未认证请求（tenant 域用 `AuthenticationGuard`，管理员域用 `AdminAuthGuard`）。
- 密码使用 `@nestjs/authentication` 的哈希策略；会话 / 刷新令牌只存哈希；登出与会话撤销即时生效。
- pino 日志脱敏 `cookie`、`password`、`authorization` 等字段。

## 备注

- 本仓库当前按“单机、无 Docker 部署、无 Redis/无付费服务”约束做脚手架默认值。
- 根目录 `.npmrc` 指向 `https://registry.npmmirror.com`（国内网络安装更稳定）；如需切回官方源可删除后重新安装。
