# 后台管理端授权与域名方案 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 用 `@nestjs/authorization` 实现默认拒绝的路由授权，提供管理端用户管理接口（列表、改角色、禁用/启用），并把后台直连 `api-xxx.mypandora.cn`，CORS/CSRF 支持多来源。

**Architecture:** `AuthorizationModule.forRoot()` 全局守卫，策略类使用 `@Policy()`，路由用 `@Can()` 声明。管理接口位于新模块 `modules/admin`，写操作与 outbox 同事务。禁用用户通过 `users.disabled_at` 实现，认证 provider 只接受未禁用用户。

**Tech Stack:** NestJS 12, `@nestjs/authorization@1.0.0`, `@nestjs/authentication@1.1.0`, Drizzle ORM + PostgreSQL, Zod 4, SvelteKit 3, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-23-admin-authz-design.md`

## Global Constraints

- `@nestjs/authorization` 版本精确为 `1.0.0`；加入 `pnpm-workspace.yaml` 的 `minimumReleaseAgeExclude`。
- 相对导入必须带 `.js` 扩展名；路径别名 `@core/*`、`@modules/*`、`@shared/*`。
- 校验错误保持 `422 + { statusCode, message: 'Validation failed', errors }`。
- Svelte 5 一律 runes；Vitest 开启 `expect.requireAssertions`。
- 每个任务结束前运行本任务相关测试；全部任务完成后跑完整回归（见任务 8）。
- 本项目目录不是 git 仓库，"提交" 步骤改为：每个任务完成后运行该任务的验证命令并记录结果，不执行 git 命令。

## Review Focus

- 普通用户访问 `/api/v1/admin/*` 应得到 403，而不是 200 或 500。
- 未登录访问受保护接口应得到 401（现有行为保持）。
- 管理员禁用自己或移除自己的 admin 角色应得到 400，数据不变。
- 被禁用用户持有的会话/Bearer token 应立即失效（401），且不能再用密码登录。
- 角色或禁用操作失败时，outbox 消息不应残留（事务回滚）。
- 生产环境缺少 `MAIL_SMTP_URL` 时启动应失败，而不是静默写日志。
- `WEB_ORIGINS` 含多个值、尾部斜杠、空白时，CORS 与 CSRF 都应接受每个合法来源，拒绝其他来源。

---

### Task 1: 接入 `@nestjs/authorization`，默认拒绝 + 现有路由补全权限声明

**Files:**
- Modify: `pnpm-workspace.yaml`（`minimumReleaseAgeExclude` 增加 `'@nestjs/authorization@1.0.0'`）
- Modify: `apps/api/package.json`（依赖 `"@nestjs/authorization": "1.0.0"`，通过 `pnpm --filter api add @nestjs/authorization@1.0.0 --save-exact` 安装）
- Create: `apps/api/src/modules/auth/policies/account.policy.ts`
- Modify: `apps/api/src/app.module.ts`（imports 增加 `AuthorizationModule.forRoot()`）
- Modify: `apps/api/src/modules/auth/auth.controller.ts`
- Modify: `apps/api/src/modules/auth/sessions.controller.ts`
- Modify: `apps/api/src/modules/notes/notes.controller.ts`
- Test: `apps/api/test/app.e2e-spec.ts`（已有用例必须保持通过）

**Interfaces:**
- Consumes: `AuthUser`（`@modules/users/user.types.js`）。
- Produces: `AccountPolicy`，能力 `signedIn(user: AuthUser | null): boolean`，用户为空返回 `false`。

- [ ] **Step 1: 安装依赖并加入 pnpm 供应链豁免**

运行：`pnpm --filter api add @nestjs/authorization@1.0.0 --save-exact`，并在 `pnpm-workspace.yaml` 的 `minimumReleaseAgeExclude` 列表中加入 `'@nestjs/authorization@1.0.0'`（保持字母序）。
预期：安装成功，`apps/api/package.json` 出现 `"@nestjs/authorization": "1.0.0"`。

- [ ] **Step 2: 写 `AccountPolicy`**

在 `policies/account.policy.ts` 中用 `@Policy()` 装饰类，方法 `signedIn(user: AuthUser | null): boolean` 返回 `user !== null`。

- [ ] **Step 3: 注册全局授权模块**

在 `AppModule` 的 `imports` 中加入 `AuthorizationModule.forRoot()`（从 `@nestjs/authorization` 导入）。

- [ ] **Step 4: 给现有路由补权限声明**

- `AuthController`：`GET me`、`PATCH me`、`POST sign-out-everywhere`、`POST email/verification` 方法上加 `@Can(AccountPolicy, 'signedIn')`。其余路由已有 `@Public()`，保持不变。
- `SessionsController`：类级别加 `@Can(AccountPolicy, 'signedIn')`。
- `NotesController`：类级别加 `@Can(AccountPolicy, 'signedIn')`。

- [ ] **Step 5: 运行 e2e，确认未登录仍为 401，已登录流程仍然通过**

运行：`TEST_DATABASE_URL=postgres://<user>@localhost:5432/nest_svelte_starter_test pnpm --filter api test:e2e`
预期：原有用例全部 PASS。若某个路由被 403/拒绝，说明漏了 `@Can` 或 `@Public()`。

- [ ] **Step 6: 类型与 lint**

运行：`pnpm --filter api check && pnpm --filter api lint`
预期：无错误。

---

### Task 2: 多来源 CORS/CSRF（`WEB_ORIGINS`）与生产邮件 fail-fast

**Files:**
- Modify: `apps/api/src/core/config/app.config.ts`（替换 `WEB_ORIGIN` 为 `WEB_ORIGINS`；新增生产环境 SMTP 校验）
- Modify: `apps/api/src/core/config/app.config.spec.ts`
- Modify: `apps/api/src/bootstrap.ts`
- Modify: `apps/api/src/app.module.ts`（`trustedOrigins` 使用数组）
- Modify: `apps/api/test/setup-env.ts`（`WEB_ORIGIN` → `WEB_ORIGINS`）
- Modify: `.env.example`、`README.md`（同步 `WEB_ORIGINS` 与 `PUBLIC_API_BASE` 说明；此处仅改 `WEB_ORIGIN` 相关段落）

**Interfaces:**
- Produces: `AppConfig.webOrigins: string[]`（已去尾斜杠、已去空白、已去空项，默认 `['http://localhost:5173']`）；`AppConfig.webOrigin` 删除。
- Produces: 认证链接默认值使用 `webOrigins[0]`。

- [ ] **Step 1: 写失败测试**

在 `app.config.spec.ts` 增加：
- `WEB_ORIGINS: 'https://a.mypandora.cn/, https://b.mypandora.cn'` → `webOrigins` 为 `['https://a.mypandora.cn', 'https://b.mypandora.cn']`。
- `NODE_ENV: 'production'`，`MAIL_SMTP_URL` 为空 → `validateEnv` 抛出 `/MAIL_SMTP_URL/`。

- [ ] **Step 2: 运行，确认失败**

运行：`pnpm --filter api test -- app.config`
预期：FAIL。

- [ ] **Step 3: 实现**

- `envSchema`：`WEB_ORIGINS: z.string().trim().optional()`，删除 `WEB_ORIGIN`。
- `loadAppConfig`：解析为数组，去尾斜杠、去空白、去空项；空则回退到 `http://localhost:${webPort}`。
- `validateEnv`：`NODE_ENV === 'production'` 且 `MAIL_SMTP_URL` 为空时抛错 `MAIL_SMTP_URL is required in production`。
- `bootstrap.ts`：`enableCors({ origin: webOrigins, credentials: true })`，`enableCsrfProtection({ trustedOrigins: webOrigins })`。
- `app.module.ts`：`trustedOrigins: configService.get('app.webOrigins', { infer: true })`。
- `magicLinkUrl` 等默认值改用 `webOrigins[0]`。

- [ ] **Step 4: 运行，确认通过**

运行：`pnpm --filter api test -- app.config` 与 `pnpm --filter api check`
预期：PASS。

- [ ] **Step 5: 更新 `.env.example` 与 `README.md`**

把 `WEB_ORIGIN` 替换为 `WEB_ORIGINS`（逗号分隔示例：`https://xxx.mypandora.cn`），说明生产环境必须配置 `MAIL_SMTP_URL`。

---

### Task 3: 数据库：`users.disabled_at` 与仓储方法

**Files:**
- Modify: `apps/api/src/core/database/schema/users.ts`（新增 `disabledAt`）
- Create: `apps/api/drizzle/0001_*.sql`（由 `pnpm db:generate` 生成，文件名由 drizzle 决定）
- Modify: `apps/api/src/modules/users/users.repository.ts`
- Test: `apps/api/src/modules/users/users.repository.spec.ts`（若无数据库则跳过 DB 部分；本任务以 e2e 为准，此处只做类型检查）

**Interfaces:**
- Produces:
  - `UsersRepository.findActiveById(id: string): Promise<AuthUser | null>`：`disabled_at` 为空才返回。
  - `UsersRepository.findCredentials` 返回值增加 `disabledAt: Date | null`。
  - `UsersRepository.listPaginated(query: { page: number; limit: number; search?: string }): Promise<[AdminUserRow[], number]>`，其中 `AdminUserRow = AuthUser & { disabledAt: Date | null }`。
  - `UsersRepository.updateRoles(userId: string, roles: UserRole[]): Promise<AdminUserRow | null>`。
  - `UsersRepository.setDisabled(userId: string, disabled: boolean): Promise<AdminUserRow | null>`（`disabled` 为 true 时写入 `now()`，否则置空）。
  - `UsersRepository.findAdminById(id: string): Promise<AdminUserRow | null>`。

- [ ] **Step 1: 在 schema 增加字段**

`users` 表新增 `disabledAt: timestamp('disabled_at', { withTimezone: true })`（可空）。

- [ ] **Step 2: 生成迁移并检查**

运行：`pnpm db:generate`。检查生成的 SQL 只包含 `ALTER TABLE "users" ADD COLUMN "disabled_at" timestamp with time zone;`，不应改动 `nest_outbox` 或其他表。

- [ ] **Step 3: 实现仓储方法**

`listPaginated` 使用 `ilike` 搜索 `email` 与 `display_name`，`order by created_at desc`，并用与 `NotesService.findAll` 相同的 `Promise.all` + `count(*)::int` 模式。`updateRoles` 与 `setDisabled` 使用 `update ... returning`，并更新 `updatedAt`。

- [ ] **Step 4: 类型检查**

运行：`pnpm --filter api check`
预期：无错误。

---

### Task 4: 禁用用户立即失效

**Files:**
- Modify: `apps/api/src/modules/auth/providers/session-auth.provider.ts`（`findById` → `findActiveById`）
- Modify: `apps/api/src/modules/auth/providers/jwt-auth.provider.ts`（同上）
- Modify: `apps/api/src/modules/auth/auth.service.ts`（`verifyCredentials` 拒绝禁用账号）
- Test: `apps/api/test/app.e2e-spec.ts`（新增一个用例，见 Step 1）

**Interfaces:**
- Consumes: `UsersRepository.findActiveById`、`findCredentials().disabledAt`。

- [ ] **Step 1: 写 e2e 失败用例**

在 `describe('auth')` 增加用例：通过 `UsersRepository` 或直接 SQL 把某用户 `disabled_at` 设为 `now()`，然后：
- 原 sign-in 请求返回 401；
- 原 cookie 访问 `GET /api/v1/auth/me` 返回 401；
- 用 `POST /api/v1/auth/token` 获得的 access token 访问 `GET /api/v1/auth/me` 返回 401。

- [ ] **Step 2: 运行，确认失败**

运行：`TEST_DATABASE_URL=... pnpm --filter api test:e2e`
预期：新用例 FAIL（当前 sign-in 与 provider 仍然接受禁用用户）。

- [ ] **Step 3: 实现**

- 两个 provider 的 `validate` 改为调用 `findActiveById`。
- `verifyCredentials`：`found.disabledAt !== null` 时抛 `UnauthorizedException('Invalid email or password')`（与密码错误同一文案，避免泄露账号状态）。

- [ ] **Step 4: 运行，确认通过**

预期：新用例与原有用例全部 PASS。

---

### Task 5: 管理端 Zod 契约

**Files:**
- Create: `packages/contracts/src/admin.ts`
- Modify: `packages/contracts/src/index.ts`（导出 `./admin.js`）
- Create: `apps/api/src/modules/admin/dto/admin-users.dto.ts`（re-export 契约，同 `sign-in.dto.ts` 的写法）

**Interfaces:**
- Produces（契约）:
  - `adminUsersQuerySchema = z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(20), search: z.string().trim().max(100).optional() })`
  - `updateUserRolesSchema = z.object({ roles: z.array(z.enum(['user', 'admin'])).min(1).max(2) })`
  - `setUserStatusSchema = z.object({ disabled: z.boolean() })`
  - 对应类型 `AdminUsersQuery`、`UpdateUserRolesInput`、`SetUserStatusInput`。
- 注意：`roles` 数组去重；若出现重复值，契约层用 `.refine` 拒绝（`roles must be unique`）。

- [ ] **Step 1: 写契约单元测试**

在 `packages/contracts` 中（若该包没有测试框架，改在 `apps/api/src/modules/admin/dto/admin-users.dto.spec.ts` 中测试）：
- `roles: ['admin', 'admin']` 被拒绝；
- `roles: []` 被拒绝；
- `page: '2'` 被转换为数字 `2`。

- [ ] **Step 2: 实现并运行**

运行：`pnpm --filter api test` 与 `pnpm --filter api check`。
预期：PASS。

---

### Task 6: 管理端模块：策略、控制器、服务

**Files:**
- Create: `apps/api/src/modules/admin/policies/admin.policy.ts`
- Create: `apps/api/src/modules/admin/admin.service.ts`
- Create: `apps/api/src/modules/admin/admin.controller.ts`
- Create: `apps/api/src/modules/admin/admin.module.ts`
- Modify: `apps/api/src/app.module.ts`（imports 增加 `AdminModule`）
- Modify: `apps/api/src/modules/auth/auth.module.ts`（`exports: [AuthService]`，供 AdminModule 调用 `signOutEverywhere`）
- Test: `apps/api/test/app.e2e-spec.ts`（新增 `describe('admin')`）

**Interfaces:**
- Consumes: `UsersRepository`（任务 3）、`AuthService.signOutEverywhere(userId)`、`Outbox`（`@nestjs/outbox`，与 `NotesService` 相同注入方式）、契约（任务 5）。
- Produces:
  - `AdminPolicy`：能力 `manageUsers(user: AuthUser | null): boolean`、`updateUserRoles(user: AuthUser | null): boolean`、`setUserStatus(user: AuthUser | null): boolean`，均要求 `user?.roles.includes('admin') === true`。
  - `AdminService`：`listUsers(query)`、`updateRoles(actorId, targetId, roles)`、`setStatus(actorId, targetId, disabled)`。

**路由（全部前缀 `/api/v1`）：**
- `GET /admin/users`：`@Can(AccountPolicy, 'signedIn')` + `@Can(AdminPolicy, 'manageUsers')`。返回 `paginate(rows, total, page, limit)`（复用 `shared/pagination.ts`）。
- `PATCH /admin/users/:id/roles`：`@Can(AccountPolicy, 'signedIn')` + `@Can(AdminPolicy, 'updateUserRoles')`。
- `PATCH /admin/users/:id/status`：`@Can(AccountPolicy, 'signedIn')` + `@Can(AdminPolicy, 'setUserStatus')`。

**业务规则：**
- 目标用户不存在：404。
- `actorId === targetId` 且尝试移除 `admin` 角色或禁用自己：400，消息 `Cannot demote or disable yourself`。
- 修改角色：在同一事务内更新 `users.roles` 并 `outbox.add(tx, { topic: 'user.role_changed', key: targetId, payload: { userId, actorId, roles } })`。
- 禁用：在同一事务内设置 `disabled_at` 并写入 `user.status_changed`；事务提交后调用 `AuthService.signOutEverywhere(targetId)` 撤销会话与 refresh token。
- 启用：只写 `disabled_at = null` 与 `user.status_changed`，不做撤销。

- [ ] **Step 1: 写 e2e 失败用例（`describe('admin')`）**

用例（每个用例先注册一个管理员：sign-up 后用 `pool.query` 把其 `roles` 设为 `{admin}`，再重新 sign-in）：
- 普通用户 `GET /api/v1/admin/users` → 403；未登录 → 401。
- 管理员 `GET /api/v1/admin/users?search=ada` → 200，`items` 包含 `ada@example.com`，且不含 `passwordHash`。
- 管理员 `PATCH /admin/users/:otherId/roles` body `{ roles: ['user','admin'] }` → 200，数据库中 `roles` 已更新，`nest_outbox` 中存在 `user.role_changed`。
- 管理员 `PATCH /admin/users/:selfId/roles` body `{ roles: ['user'] }` → 400。
- 管理员 `PATCH /admin/users/:otherId/status` body `{ disabled: true }` → 200；该用户随后 sign-in 返回 401（与任务 4 联动）。
- 管理员 `PATCH /admin/users/:selfId/status` body `{ disabled: true }` → 400。
- 不存在的 UUID → 404。

- [ ] **Step 2: 运行，确认失败**

预期：新用例 FAIL（模块尚不存在）。

- [ ] **Step 3: 实现 `AdminPolicy`**

`@Policy()` 类，三个能力方法，参数均为 `(user: AuthUser | null)`，返回 `boolean`。

- [ ] **Step 4: 实现 `AdminService` 与 `AdminController`**

- 控制器类级别 `@Can(AccountPolicy, 'signedIn')`，方法级别 `@Can(AdminPolicy, ...)`。
- 参数用 `@CurrentUser('id')` 取得 `actorId`。
- 请求体使用 `zBody(schema)`，与 `NotesController` 一致。
- 事务模式与 `NotesService.create` 相同（`this.db.transaction(async (tx) => ...)`，`outbox.add(tx, message)`）。

- [ ] **Step 5: 运行 e2e**

运行：`TEST_DATABASE_URL=... pnpm --filter api test:e2e`
预期：`admin` 与原有用例全部 PASS。

- [ ] **Step 6: 为 `AdminPolicy` 写单元测试**

在 `admin.policy.spec.ts` 中覆盖：`null` 用户 → false；`roles: ['user']` → false；`roles: ['user','admin']` → true。每个用例必须包含 `expect`。
运行：`pnpm --filter api test -- admin.policy`，预期 PASS。

---

### Task 7: 前端：后台直连 API 域名

**Files:**
- Modify: `apps/web/src/env.ts`（新增公共变量 `PUBLIC_API_BASE`，默认 `/api/v1`）
- Modify: `apps/web/src/lib/api/client.ts`（`API_BASE` 改为从环境变量读取）
- Modify: `apps/web/src/lib/api/client.spec.ts`（若引用 `API_BASE` 则同步）
- Modify: `.env.example`（增加 `PUBLIC_API_BASE=`，注释说明生产填 `https://api-xxx.mypandora.cn/api/v1`）

**Interfaces:**
- Produces: `API_BASE: string`，默认 `/api/v1`（开发态经 Vite 代理），生产态为 `PUBLIC_API_BASE`。

- [ ] **Step 1: 确认 SvelteKit 3 的公共环境变量 API**

使用 Context7 查询 SvelteKit 3 中 `defineEnvVars` 对公共变量（public）的用法，确认导入路径（预期为 `$app/env/public` 或同类）。AGENTS.md 要求先查文档，不得猜测。

- [ ] **Step 2: 写失败测试**

在 `client.spec.ts` 增加断言：`API_BASE` 在未配置时等于 `/api/v1`。
运行：`pnpm --filter web test`，预期 FAIL（若 `API_BASE` 尚未导出为可断言形式则先改为导出函数或常量）。

- [ ] **Step 3: 实现**

按 Step 1 查到的 API 读取 `PUBLIC_API_BASE`，去尾斜杠，为空时回退 `/api/v1`。`api()` 的 `fetch` 调用不需要改其他逻辑；`credentials: 'include'` 保持。

- [ ] **Step 4: 运行**

运行：`pnpm --filter web test && pnpm --filter web check`。预期 PASS。

---

### Task 8: 文档、完整回归与收尾

**Files:**
- Modify: `README.md`（授权章节、`WEB_ORIGINS`、`PUBLIC_API_BASE`、生产域名示例 `xxx.mypandora.cn` / `api-xxx.mypandora.cn`、反代需设置 `X-Forwarded-For` 与 `TRUST_PROXY=true`）
- Modify: `.env.example`（确认与代码一致）

- [ ] **Step 1: 更新 README**

同步第 102、159、169、183 行附近关于 `WEB_ORIGIN`、`/api` 同源转发与 CSRF 的描述。

- [ ] **Step 2: 完整回归**

运行：`pnpm check && pnpm lint && pnpm test && pnpm build`
预期：全部通过。

- [ ] **Step 3: API e2e（涉及 DB/认证/outbox，必须运行）**

运行：`TEST_DATABASE_URL=postgres://<user>@localhost:5432/nest_svelte_starter_test pnpm --filter api test:e2e`
预期：全部通过。

- [ ] **Step 4: 检查迁移文件**

确认 `apps/api/drizzle/meta/_journal.json` 包含新迁移，且 `pnpm db:migrate` 在测试库上可执行。

- [ ] **Step 5: 汇报**

给用户列出：修改的文件、测试结果、以及不在本计划范围内的内容（后台管理页面 UI、iOS 认证、Swagger 生产环境导出）作为后续工作。

---

## 自检结论

- 设计文档 5.1–5.7 节均有对应任务：授权（1、6）、角色与禁用（3、4、6）、管理端接口（5、6）、域名与 Cookie（7）、CORS/CSRF（2）、反代与限流（8 文档）、邮件 fail-fast（2）。
- 设计 5.3 中的 `user.role_changed` / `user.status_changed` 在任务 6 中定义。
- 设计未涵盖后台管理页面 UI，本计划不包含；在任务 8 汇报中列为后续工作。
- 任务 1 的 `signedIn` 能力签名在任务 6 中复用，名称一致。
- `AuthService.signOutEverywhere` 在任务 6 通过 `exports` 暴露，与任务 6 的 Consumes 一致。
