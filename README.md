# nest-svelte-starter

一个可以直接开工的全栈脚手架：**NestJS 12（batteries-included）** 作为后端，**SvelteKit 3 + Svelte 5（Runes）+ shadcn-svelte（nova 风格）+ Tailwind CSS 4** 作为前端，PostgreSQL 作为数据库。

灵感来自 Trilon 的文章 [Why NestJS is becoming batteries-included](https://trilon.io/blog/why-nestjs-is-becoming-batteries-included)：直接采用官方新发布的一等公民包（`@nestjs/authentication`、`@nestjs/outbox`、`@nestjs/mail`），并在脚手架层面采用 Drizzle + Zod 的类型化主线。

## 技术栈

| 层 | 选型 |
| --- | --- |
| 后端框架 | NestJS 12 · Express · TypeScript（ESM + NodeNext） |
| 认证 | `@nestjs/authentication`：Cookie 会话、JWT + 刷新令牌轮换、邮箱验证、密码重置、魔法链接 |
| 数据 | Drizzle ORM + PostgreSQL（`drizzle-kit` 迁移） |
| 校验/契约 | Zod（API 输入校验 + `packages/contracts` 共享契约） |
| 事务性消息 | `@nestjs/outbox` + PostgreSQL outbox store（`schema: nest_outbox`） |
| 邮件 | `@nestjs/mail`：SMTP / 日志传输（开发默认） |
| 存储 | 官方 `@nestjs/storage`：本地 `LocalDisk` / 阿里云 OSS（`S3Disk` S3 兼容）+ CDN（可切换） |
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
│   │   │   │   ├── filters/      # 统一错误信封
│   │   │   │   └── health/
│   │   │   ├── modules/
│   │   │   │   ├── users/        # 用户仓储与 AuthUser 映射
│   │   │   │   ├── auth/         # 认证控制器/服务、Drizzle auth store、handler
│   │   │   │   └── notes/        # 示例资源：CRUD + outbox 事件 + 消费者
│   │   │   └── shared/           # 分页、Zod 校验 pipe
│   │   ├── drizzle/              # SQL 迁移（含 outbox schema）
│   │   └── test/                 # e2e 测试
│   └── web/                      # SvelteKit 前端（默认 5180）
│       ├── src/
│       │   ├── env.ts            # SvelteKit 3 类型化环境变量（defineEnvVars）
│       │   ├── hooks.server.ts   # /api 代理（生产态同源转发时可用）
│       │   ├── lib/
│       │   │   ├── api/          # fetch 封装、认证与笔记 API
│       │   │   ├── auth.svelte.ts# Runes 认证状态
│       │   │   └── components/   # 业务组件 + ui/（shadcn-svelte）
│       │   └── routes/
│       ├── svelte.config.js?     #（无；SvelteKit 3 配置在 vite.config.js）
│       └── vite.config.js        # Cloudflare adapter + /api dev proxy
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

# 编辑 .env：至少填好 DATABASE_URL 和 AUTH_JWT_SECRET
# 生成密钥：openssl rand -base64 32

pnpm db:migrate
pnpm db:seed    # 可选：创建本地开发测试账号/示例笔记（幂等）
pnpm db:reset   # 可选：清空本地业务/outbox 数据并补齐迁移（保留迁移记录）
pnpm dev        # 同时启动 API（:4100）和 Web（:5180）
```

打开 <http://localhost:5180>。未配置 `MAIL_SMTP_URL` 时邮件使用日志传输，验证 / 重置 / 魔法链接会打印在 API 终端日志里。

### 端口与入口

| 地址 | 说明 |
| --- | --- |
| <http://localhost:5180> | SvelteKit 前端（开发态 Vite 代理 `/api` 到 4100） |
| <http://localhost:4100/api/v1> | REST API 基址 |
| <http://localhost:4100/docs> | Swagger（非 production / test 环境启用） |
| <http://localhost:4100/api/v1/health> | 健康检查（DB 不可用时返回 503） |

## 已实现的功能

**认证（`/api/v1/auth`）**

- `POST sign-up`、`sign-in`、`sign-out`，`GET/PATCH me`
- `POST email/verification`、`email/verify`（发验证邮件 / 消费 token）
- `POST password/forgot`、`password/reset`
- `POST magic-link`、`magic-link/consume`
- `POST token`、`token/refresh`、`token/revoke`（JWT 场景）
- `GET sessions`、`DELETE sessions/:id`、`POST sessions/revoke-all`

会话 Cookie 为 `__Host-sid`（`HttpOnly`、`Secure`、`SameSite=Lax`）。浏览器端走同源 `/api`（开发态 Vite 代理；生产态可由 Web 侧代理或网关统一入口），并启用 CSRF 来源校验（`WEB_ORIGINS`）。

**授权（`@nestjs/authorization`）**

- 全局默认拒绝：每个路由必须带 `@Can(Policy, 'ability')`、`@Can.Anyone()` 或 `@Public()`，否则返回 403。
- 策略类使用 `@Policy()`，放在模块内（如 `modules/auth/policies/account.policy.ts`、`modules/admin/policies/admin.policy.ts`），并注册为模块 provider。
- 角色存放在 `users.roles`（`user` / `admin`）。账号可被管理员禁用（`users.disabled_at`），禁用后会话与 Bearer token 立即失效。
- 管理接口（仅 admin）：`GET /api/v1/admin/users`、`PATCH /api/v1/admin/users/:id/roles`、`PATCH /api/v1/admin/users/:id/status`。管理员不能降级或禁用自己（400）。

**示例资源：笔记（`/api/v1/notes`，需登录）**

- 列表：`GET /notes?page=1&limit=20&search=关键字`
- 创建 / 更新 / 删除：`POST /notes`、`PATCH /notes/:id`、`DELETE /notes/:id`（只能访问自己的笔记，越权返回 404）
- 创建笔记时，笔记写入与 outbox 消息（topic `note.created`）在**同一个数据库事务**中提交；`NoteEventsHandler` 以 consumer `notes-audit-log` 订阅并消费，自带 inbox 去重。

**基础设施**

- Drizzle schema + SQL 迁移（`apps/api/drizzle/`），数据库命令见「常用脚本」（其中 `db:reset` 清空数据，保留 `drizzle.__drizzle_migrations` 与 `nest_outbox.migrations`）
- Zod 环境变量 fail-fast（生产环境拒绝占位 `AUTH_JWT_SECRET`，OSS 配置缺失时拒绝启动）
- 存储使用官方 `@nestjs/storage`：`local`（`LocalDisk`，生产需配 `STORAGE_PUBLIC_BASE_URL`，开发默认 `/api/v1/files`）或 `oss`（`S3Disk` + 阿里云 OSS S3 兼容 endpoint，需配 `OSS_CDN_BASE_URL`）；通用上传 `POST /api/v1/files` 与公开读取 `GET /api/v1/files/:key`，头像存储在 `users.avatar_key`
- PM2 单机配置：`ecosystem.config.cjs`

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
| `pnpm db:reset` | 用 `TRUNCATE ... CASCADE` 清空业务表与 outbox 数据表，保留 `drizzle.__drizzle_migrations` 与 `nest_outbox.migrations` 并自动应用待执行迁移；生产环境需 `ALLOW_DB_RESET=true` |

## 测试

```bash
# 单元测试
pnpm test

# e2e（先准备测试库）
createdb nest_svelte_starter_test
TEST_DATABASE_URL=postgres://<user>@localhost:5432/nest_svelte_starter_test pnpm test:e2e
```

- API e2e 位于 `apps/api/test/app.e2e-spec.ts`，覆盖注册 / 登录 / 验证 / 重置 / 魔法链接 / 令牌 / 会话 / 笔记 CRUD / outbox 消费 / 越权 404 / 422 校验格式。
- Web 单元测试位于 `apps/web/src/lib/api/client.spec.ts`。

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

关键环境变量（见 `.env.example`）：`NODE_ENV=production`、`DATABASE_URL`、`AUTH_JWT_SECRET`、`WEB_ORIGINS`、`MAIL_SMTP_URL`（生产必填）、`TRUST_PROXY=true`（位于反向代理后时）。

### 2) Web（Cloudflare）

Web 使用 `@sveltejs/adapter-cloudflare` 构建：

```bash
pnpm --filter web build
```

按你的 Cloudflare Pages/Workers 流程部署 `apps/web`。生产环境后台与接口分属不同子域（如 `https://xxx.mypandora.cn` 与 `https://api-xxx.mypandora.cn`，同属 `mypandora.cn` 站点）：后台通过 `PUBLIC_API_BASE=https://api-xxx.mypandora.cn/api/v1` 直连接口（Cloudflare 构建环境变量中配置），API 的 `WEB_ORIGINS` 填后台域名。仓库内的 `hooks.server.ts` `/api` 转发仅用于 Node/preview 场景。

## 约定与扩展

- **新增后端模块**：在 `apps/api/src/modules/<name>` 创建 module/controller/service，并在 `src/core/database/schema/` 增加 Drizzle 表定义后导出到 `schema/index.ts`，再执行 `pnpm db:generate` / `pnpm db:migrate`。
- **共享契约**：请求/响应契约优先放在 `packages/contracts/src/*`，API 用 Zod 校验，Web 复用同一类型。
- **事务性事件**：注入 `Outbox`，在同一 Drizzle 事务内写业务数据并 `outbox.add(tx, ...)`；消费者使用稳定 `consumer` 名称。
- **新增页面**：放在 `apps/web/src/routes/(app)/...` 下并参考 dashboard 的登录守卫。
- **环境变量**：API 在 `src/core/config` 中集中校验；Web 运行时变量在 `apps/web/src/env.ts` 用 `defineEnvVars` 声明。

## 安全默认值

- Helmet 安全响应头；Zod 输入校验（统一 422 错误结构）。
- 全局限流 + 认证端点更严格的 `@Throttle`。
- 非 `@Public()` 路由默认要求认证；CSRF 来源校验基于 `WEB_ORIGINS` 可信来源列表。
- 密码使用 `@nestjs/authentication` 的哈希策略；会话 / 刷新令牌只存哈希；登出与会话撤销即时生效。
- pino 日志脱敏 `cookie`、`password`、`authorization` 等字段。

## 备注

- 本仓库当前按“单机、无 Docker 部署、无 Redis/无付费服务”约束做脚手架默认值。
- 根目录 `.npmrc` 指向 `https://registry.npmmirror.com`（国内网络安装更稳定）；如需切回官方源可删除后重新安装。
