# 后台管理端授权与域名方案设计

日期：2026-12-23
状态：已确认（用户已确认：每个项目的用户体系相互独立）

## 1. 意图与背景

这是一个多项目复用的全栈脚手架。每个子项目部署为：

- 后台管理端：`https://xxx.mypandora.cn`，部署在 Cloudflare（SvelteKit）
- 后台接口：`https://api-xxx.mypandora.cn`，部署在阿里云 ECS（NestJS，PM2 单实例）
- 每个子项目的用户体系相互独立（独立的数据库与用户表，互不共享账号）

iOS 客户端后续会请求同一个 `api-xxx` 域名，本期不实现。

当前问题：角色字段 `users.roles` 已存在，但没有任何授权逻辑。应当使用 NestJS 官方的 `@nestjs/authorization` 实现，而不是自研 `RolesGuard`，以保证不同 agent 的实现一致。

## 2. 目标 / 非目标 / 反目标

**目标**

- 用 `@nestjs/authorization` 实现路由级与服务级授权，默认拒绝。
- 提供管理端第一批能力：用户列表、禁用/启用、修改角色。
- 后台直接请求 `api-xxx` 域名，不再经过 Cloudflare Worker 转发 `/api`。
- CORS 与 CSRF 的可信来源支持配置为数组。

**非目标**

- 不实现 iOS 的 Bearer 认证流程（仅保证不破坏现有 `/auth/token`）。
- 不建立权限表（permission table）或动态角色配置；角色仅 `user` 与 `admin` 两个固定值。
- 不做跨项目的超级管理员。

**反目标**

- 不允许新接口在没有 `@Can`、`@Can.Anyone()`、`@Public()` 的情况下上线（由默认拒绝保证）。
- 不把资源归属判断（如“只能访问自己的笔记”）放进 Policy 之外的地方随意实现；资源归属统一在 service 查询中按 `userId` 过滤，越权返回 404。

## 3. 约束

- 依赖版本：`@nestjs/authorization@1.0.0`（peer：`@nestjs/common@^12`、`@nestjs/core@^12`、`@nestjs/authentication>=0.1.0`，与现有 `@nestjs/authentication@1.1.0` 兼容）。
- `pnpm-workspace.yaml` 的 `minimumReleaseAgeExclude` 中需要加入 `@nestjs/authorization@1.0.0`，否则安装会被供应链策略拦截。
- 项目目录当前不是 git 仓库，本文档无法按 `docs/superpowers/specs` 提交；文件保留在工作区中。
- AGENTS.md 约定：ESM 相对导入带 `.js`；Zod 校验；API 错误格式 `422 + { statusCode, message, errors }`。

## 4. 方案比较

| 方案 | 说明 | 结论 |
|---|---|---|
| A. 自研 `RolesGuard` + `@Roles()` | 简单，但不是官方方案，后续每个 agent 可能各写一套 | 不采用 |
| B. `@nestjs/authorization`（Policy + `@Can`） | 官方包，默认拒绝，支持服务内资源判断 | **采用** |
| C. CASL 等第三方库 | 功能强，但不是 NestJS 官方，依赖更多 | 不采用 |

## 5. 设计

### 5.1 授权

- 在 `AppModule` 中注册 `AuthorizationModule.forRoot()`（全局守卫，默认拒绝）。
- Policy 类放在各模块的 `policies/` 目录，使用 `@Policy()` 装饰。
- 第一批 Policy：
  - `AccountPolicy.signedIn(user)`：用于所有“已登录即可”的接口（如 `GET /auth/me`、`PATCH /auth/me`、笔记 CRUD）。
  - `AdminPolicy`：`manageUsers(user)`、`updateUserRole(user)`、`setUserStatus(user)`，判断 `user?.roles.includes('admin')`。
- 不使用 `before()` 超级用户放行，每个能力显式声明，避免隐式越权。

### 5.2 角色

- 继续使用 `users.roles`（`varchar[]`），取值 `user` | `admin`，默认 `['user']`。
- 新增 `users.disabled_at`（可空时间戳）用于禁用账号。禁用后，`validate()` 返回 `null`，会话与 JWT 立即失效。

### 5.3 管理端接口

- `GET /api/v1/admin/users`：分页、按邮箱/显示名搜索。`@Can(AdminPolicy, 'manageUsers')`。
- `PATCH /api/v1/admin/users/:id/role`：修改角色。`@Can(AdminPolicy, 'updateUserRole')`。
- `PATCH /api/v1/admin/users/:id/status`：禁用/启用。`@Can(AdminPolicy, 'setUserStatus')`。
- 禁止管理员修改或禁用自己（避免自锁），返回 400。
- 所有写操作在同一事务内写入 outbox 消息 `user.role_changed` / `user.status_changed`（沿用 `@nestjs/outbox` 约定）。

### 5.4 域名与 Cookie

- 后台：`https://xxx.mypandora.cn`；接口：`https://api-xxx.mypandora.cn`；二者同站（`mypandora.cn`）。
- Cookie 仍为 `__Host-sid`（`Secure`、`HttpOnly`、`SameSite=Lax`），由 `api-xxx` 域名下发，后台以 `credentials: 'include'` 跨源请求。
- 后台 `apps/web/src/lib/api/client.ts` 的 `API_BASE` 改为由环境变量 `PUBLIC_API_BASE` 提供（如 `https://api-xxx.mypandora.cn/api/v1`），开发环境保留 `/api/v1` 走 Vite 代理。
- 生产环境不再依赖 `hooks.server.ts` 的 `/api` 转发；该转发仅保留给 `vite preview` / Node 本地场景。

### 5.5 CORS 与 CSRF

- 配置项 `WEB_ORIGIN` 改为 `WEB_ORIGINS`（逗号分隔，解析为数组），默认 `http://localhost:5180`。
- CORS：`enableCors({ origin: webOrigins, credentials: true })`。
- CSRF：`enableCsrfProtection({ trustedOrigins: webOrigins })`，与 `session.trustedOrigins` 共用同一列表。
- 生产环境每个项目只配置自己的后台域名，例如 `https://xxx.mypandora.cn`。

### 5.6 反向代理与限流

- ECS 前的反向代理（Nginx 或 Cloudflare Tunnel 等）必须设置 `X-Forwarded-For`，并开启 `TRUST_PROXY=true`，否则 `ThrottlerGuard` 按 IP 计数会失真。
- 本期不改限流策略，仅在部署文档中写明要求。

### 5.7 邮件

- `NODE_ENV=production` 且未配置 `MAIL_SMTP_URL` 时，启动失败（fail-fast），不再回退到 `LogMailTransport`。

## 6. 我的决定（需要你在阅读时检查）

1. Policy 类放在模块内 `policies/` 目录，而不是全局集中。
2. `AdminPolicy` 不使用 `before()` 超级放行，逐项声明能力。
3. 禁用账号通过 `disabled_at` 字段实现，而不是删除。
4. 管理员不能修改或禁用自己。
5. 所有管理写操作都写 outbox 消息，方便后续审计。
6. Swagger 在 production 仍然关闭（iOS 文档留到 iOS 阶段处理）。

## 7. 留给实现者的事项

- 为每个现有路由补充 `@Can` / `@Public()`，否则会被默认拒绝；e2e 测试需要同步更新。
- 为 `AccountPolicy` 与 `AdminPolicy` 补充单元测试（`expect.requireAssertions`）。
- 更新 `.env.example`（`WEB_ORIGINS`、`PUBLIC_API_BASE`）和 `README.md` 的部署说明。
- 生成迁移：`users` 表新增 `disabled_at`，执行 `pnpm db:generate` 并检查 SQL。
- 完成后运行 `pnpm check && pnpm lint && pnpm test && pnpm build`，并运行 API e2e（涉及认证与 DB）。

## 8. 下一步

请阅读本文档。确认无误后，我会调用 `writing-plans` 生成实现计划，再进入实现。若对第 6 节中的任何一条有异议，请直接指出。
