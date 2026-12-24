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
│   │   │   │   ├── tenant-auth/ # Apple identityToken 校验 + 租户 JWT + 刷新令牌
│   │   │   │   ├── sample/     # 示例资源：CRUD + outbox 事件 + 消费者
│   │   │   │   ├── files/      # 通用文件上传/公开读取
│   │   │   │   └── users/      # 用户仓储与 AuthUser 映射
│   │   └── test/               # e2e 测试（admin / tenant-auth / files / sample）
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
# 生产环境必须设置 WEB_ORIGINS 与（local 存储时）STORAGE_PUBLIC_BASE_URL

pnpm db:migrate
pnpm db:seed    # 可选：创建本地开发种子数据（幂等）
pnpm db:reset   # 可选：清空本地业务/outbox 数据并补齐迁移（保留迁移记录）
pnpm dev        # 同时启动 API（:4100）和 Web（:5180）
```

打开 <http://localhost:5180> → 管理台。开发环境默认创建平台管理员账号（`SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`，默认 `admin@example.com` / `password123`）；租户数据通过 iOS 端的 Sign in with Apple 创建（seed 会预置一个 demo 租户与 demo Apple subject，仅用于本地测试）。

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

**租户（Sign in with Apple，Bearer 租户 JWT，`POST /tenant/auth/apple` 以 `{ identityToken }` 换取 token）**

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/v1/tenant/auth/apple` | Apple identityToken 换取 accessToken / refreshToken / user |
| POST | `/api/v1/tenant/auth/token/refresh` | 刷新令牌轮换（旧 token 作废，重放旧 token 返回 401 并撤销家族） |
| POST | `/api/v1/tenant/auth/token/revoke` | 撤销 refresh token |
| GET | `/api/v1/tenant/auth/me` | 当前租户用户 |
| PATCH | `/api/v1/tenant/auth/me` | 更新 displayName |

**示例资源（租户域，需租户登录）**

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST/GET | `/api/v1/sample-items` | 创建 / 列表（分页 `page/limit/search`） |
| GET/PATCH/DELETE | `/api/v1/sample-items/:id` | 详情 / 更新 / 删除（只访问自己的，越权 404）；更新/删除时样本写入与 outbox 消息（topic `sample.created`）在同一事务提交，consumer `sample-audit-log` 消费 |

**文件与头像（租户域，Bearer 租户 JWT）**

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/v1/files` | 通用上传（5 MiB，PNG/JPEG/WebP，无 SVG，key 为 UUID） |
| GET | `/api/v1/files/:key` | 公开读取（`Cross-Origin-Resource-Policy: cross-origin`） |
| POST/DELETE | `/api/v1/users/me/avatar` | 头像上传（2 MiB）/ 移除（`users.avatar_key` 仅存 key） |

未实现的管理台能力（AI、用量、订阅、审计、文件概览）不提供假数据，只在 Web 中以占位卡片标注将需要的接口。

## 已实现的功能要点

- 双认证域隔离：tenant token 在 `/admin/*` 返回 401；admin token（不同密钥/iss/aud）访问 tenant 接口同样返回 401（无跨域）。
- 租户数据隔离：repository 层按 `tenant_id` 过滤；越权 404；禁用 tenant/user 时刷新令牌家族立即失效。
- 契约共享：`packages/contracts` 的 Zod schema 同时被 API 校验和 Web 复用。
- Web 管理台：登录（邮箱+密码 → `POST /admin/auth/sign-in`）→ 租户列表/用户列表/详情 → 启停（tenant/user status patch）→ 平台健康卡片；管理能力通过 Bearer token 传递，不依赖 cookie。
- Drizzle schema + SQL 迁移、seed、e2e（admin / tenant-auth / files / sample）。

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

- API e2e 位于 `apps/api/test/{admin,tenant-auth,files,sample}.e2e-spec.ts`（tenant 域通过 stub Apple verifier 覆盖）。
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

关键环境变量（见 `.env.example`）：`NODE_ENV=production`、`DATABASE_URL`、`AUTH_JWT_SECRET`、`ADMIN_JWT_SECRET`、`APPLE_CLIENT_IDS`、`WEB_ORIGINS`、`TRUST_PROXY=true`（位于反向代理后时），local 存储时需 `STORAGE_PUBLIC_BASE_URL`。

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
