# 多租户脚手架：核心租户层 + danna 扩展包

> **来源**：NestJS 官方教程 [Build a multi-tenant SaaS backend](https://docs.nestjs.com/tutorials/multi-tenant-saas) 与 [nestjs/example-multi-tenant-saas](https://github.com/nestjs/example-multi-tenant-saas) 的租户隔离 / 守卫 / 最后 owner / 审计模式移植。
>
> **取代**：`2026-12-24-ios-saas-scaffold.md` 中 “single-tenant v1” 决定、`memberships_one_active_per_user_idx` 约束，以及本文件此前两版（2026-12-24 仅 SIWA+邀请码版、同日的门店+员工密码全量版）。

---

## 0. 分层原则（先看这一节）

脚手架**不**把 danna 的产品细节写进核心。按「所有产品都会用到 / 只有组织型产品用 / 只有 danna 这类零售产品用」分三层：

| 层 | 内容 | 谁需要 | 是否进脚手架核心 |
| --- | --- | --- | --- |
| L0 身份 | `users` + `user_identities`（SIWA）、token 签发 / 刷新 / 撤销 | 所有 app（含排班 app） | 已有 |
| L1 租户内核 | `tenants`、`memberships`（多租户多成员）、`TenantGuard`、`@MinRole`、成员管理、最后 owner 保护、审计 | 任何「多人 / 多工作区」产品；**单人 app 可选**（一人一租户或直接用 `user_id`） | **✅ 现在做（本计划 Part A）** |
| L2 组织扩展 | 门店 `stores` + 店铺号、员工用户名密码 `tenant_credentials`、密码登录、店铺配额 | 只有 danna 这类「商户 → 门店 → 店员」产品 | ❌ 不进核心，做 danna 时按 Part B 增量加 |

**排班 app（医生/护士自己用、仅 SIWA）**：

- 不需要 L2：没有门店、没有店铺号、没有员工密码账号、没有配额。
- L1 用不用取决于是否会协作：
  - 确定永远单人 → 数据直接 `user_id` 归属，不挂 `TenantGuard`，脚手架里租户模块不导入即可；
  - 以后可能出现「诊所 / 科室共享排班」→ 用 L1：第一次 SIWA 登录自动建一个个人租户（owner 只有自己），业务数据统一按 `tenantId` 过滤，将来加成员不用改业务表。

**为什么 L1 现在就要做**：它涉及两个改起来很痛的结构性决定——`memberships` 去单租户约束、token 不带 `tenantId`/`role`。这两件事现在改成本最低；拖到有真实数据后再改要迁移库和客户端。

---

# Part A：脚手架核心（L1）——现在做

## A1. 目标

- 一个用户可属于多个租户；租户内角色阶梯 `owner(3) > admin(2) > member(1)`（danna 的产品映射：老板=owner、店长=admin、店员=member）。
- 租户上下文来自路径 `/tenants/:tenantId/...`，`TenantGuard` 每请求查 `memberships` 解析；token 只带身份。
- 创建 / 列出 / 改名租户；成员列表、改角色、移除；最后一个 owner 保护；审计日志同事务。
- **成员「加入方式」不在核心**：核心只提供成员管理（读 / 改 / 删）和守卫。加入入口由扩展包提供——danna 包是「老板创建员工账号」，未来的通用包可以是「邀请码 / Apple 用户加入」。

## A2. 与官方 example 的对照

| 主题 | 官方 example | 本仓库核心适配 |
| --- | --- | --- |
| 租户来源 | 路径 `/orgs/:orgId/...` | 路径 `/tenants/:tenantId/...`，`TenantGuard` 读 `request.params.tenantId` |
| 身份 | 邮箱 + 密码 | 仅 SIWA（已有 `user_identities`）；加入方式交给扩展包 |
| token 与租户 | 无租户 claims | **只带 `sub`**，不带 `tenantId`/`role` |
| 加入租户 | 邮箱邀请链接 | 不进核心（见 Part B 的「创建员工」或未来的邀请码模块） |
| 守卫 | `OrganizationGuard` + `@MinRole()` + `@CurrentMembership()` | 改名 `TenantGuard`，逻辑照搬 |
| 最后 owner | `FOR UPDATE` 锁组织行 + 锁内重读操作者角色 + 条件 UPDATE/DELETE + `refuse()` | 照搬，表名换 `tenants` / `memberships` |
| 审计 | `audit_events` + `audit(tx, entry)` 同事务 | 照搬；`actorId` 可空 `ON DELETE SET NULL` |
| durable provider / RLS | 有 / 建议 | 不做（单库单实例；官方也说明单库传 id 已足够） |

## A3. 锁定的设计决定（Part A，执行时不重议）

1. **多租户成员**：唯一键 `(tenant_id, user_id)`；**删除 `memberships_one_active_per_user_idx`**；`memberships.role` 默认 `'member'`。
2. **token 只带身份**：`TokenService.issue(userId, { method: 'apple' })` 不写 `claims: { tenantId, role }`。原因：`@nestjs/authentication` 的 refresh 会把 claims 原样带入新 token，改角色 / 移除成员后会出现“access 401 → refresh 仍旧 → 继续 401”死循环。
3. **租户上下文来自路由**：租户资源挂在 `/tenants/:tenantId/...`；`TenantGuard` 每请求查 `memberships`。`tenantId` 绝不从 body 读。
4. **状态码**：非法 `tenantId` / 非成员 / membership 非 active / tenant 非 active → **404 `Tenant not found`**；角色不足 → **403 `Requires the <role> role`**；守卫缺失时 `requireTenantId(user)` 兜底 403（现有行为保留）。
5. **角色阶梯**：`owner(3) > admin(2) > member(1)`，沿用现有 `TENANT_ROLE_VALUES`，减少既有代码改动；方法级 `@MinRole` 覆盖类级。
6. **角色规则**：admin 管理 admin/member；owner 只能由 owner 授予 / 变更 / 移除；租户至少 1 个 owner（409）。
7. **创建租户显式化**：首次 Apple 登录**只建 user + user_identity**，不自动建租户；`POST /tenants` 事务内建 tenant + owner membership + 审计。（单人 app 若需要“首次自动建个人租户”，在客户端或配置开关里做，核心接口保持显式。）
8. **移除 / 停用成员不 `revokeAll`**：`TenantGuard` 每请求查库即时生效；`revokeAll` 会误伤该用户在其他租户的会话。用户级封禁（平台管理员）保留 `revokeAll`。
9. **审计 append-only**：只 INSERT/SELECT；与业务写入同事务；被拒请求不写；`GET /tenants/:tenantId/audit-events` 需 admin+。
10. **守卫顺序**：`@UseGuards(AuthenticationGuard, TenantGuard, AuthorizationGuard)` 不可调换；`TenantGuard` 把 membership 合并进 `request.user`（`tenantId`、`role`），随后 `AuthorizationGuard` 的 `@Can(TenantPolicy, ...)` 读到带租户角色的用户。方法级 `@UseGuards` 不要和类级拆开写（Nest 顺序是 controller 级先于 method 级）。
11. **`tenants.slug`** 只做展示与唯一标识，不参与解析；生成 `slugify(name)-<6 hex>`。

## A4. 数据模型（Part A）

### `tenants`（不变）

`id uuid pk`、`name varchar(120)`、`slug varchar(80) unique`、`status varchar(20) default 'active'`、`plan varchar(40) default 'free'`、`created_at`、`updated_at`。

### `memberships`（修改）

```ts
// apps/api/src/core/database/schema/tenants.ts
export const memberships = pgTable(
  'memberships',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    role: varchar('role', { length: 20 }).notNull().default('member'), // owner | admin | member
    status: varchar('status', { length: 20 }).notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('memberships_tenant_user_idx').on(table.tenantId, table.userId),
    index('memberships_user_id_idx').on(table.userId),
    // 删除：memberships_one_active_per_user_idx
  ],
);
```

### `audit_events`（新增）

```ts
// apps/api/src/core/database/schema/audit-events.ts
export const auditEvents = pgTable(
  'audit_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    action: varchar('action', { length: 80 }).notNull(),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('audit_events_tenant_created_idx').on(table.tenantId, table.createdAt)],
);
```

核心审计动作：`tenant.created`、`tenant.renamed`、`member.role_changed`、`member.removed`（Part B 追加 `member.created`、`store.*`、`member.password_reset`）。

### 迁移

```bash
pnpm db:generate   # 新增 audit_events；DROP memberships_one_active_per_user_idx；memberships 加 user_id 索引、role 默认改 member
pnpm db:migrate
```

检查 SQL 必须含 `DROP INDEX "memberships_one_active_per_user_idx"`。本地可 `pnpm db:reset && pnpm db:seed`。

## A5. API 清单（Part A）

路径带 `/api/v1`；输入 `zBody`（422）。

| 方法 | 路径 | 鉴权 / 角色 | 请求 → 响应 | 错误 / 备注 |
| --- | --- | --- | --- | --- |
| POST | `/tenant/auth/apple` | 公开 | `{ identityToken, displayName? }` → `{ accessToken, refreshToken, user }` | **breaking**：只建 user + identity；`user` 不含 `tenantId`/`role` |
| POST | `/tenant/auth/token/refresh`、`/token/revoke` | 公开 | 现有 | claims 不含租户 |
| GET/PATCH | `/tenant/auth/me` | 登录 | 现有 | 只返回身份字段 |
| GET | `/tenants` | 登录 | → `{ id, name, slug, role, joinedAt }[]`（active 租户） | — |
| POST | `/tenants` | 登录 | `{ name: 1..100 }` → 201 租户 + `role: 'owner'` | 事务：tenant + owner membership + 审计 |
| PATCH | `/tenants/:tenantId` | owner | `{ name }` → 租户 | 审计 `tenant.renamed` |
| GET | `/tenants/:tenantId/members` | member | → `{ userId, displayName, role, status, joinedAt }[]` | 404 非成员 |
| PATCH | `/tenants/:tenantId/members/:userId` | admin | `{ role }` → 成员行 | 404 / 403 / 409；审计 `member.role_changed` |
| DELETE | `/tenants/:tenantId/members/:userId` | admin | → 204 | 404 / 403 / 409；审计 `member.removed` |
| GET | `/tenants/:tenantId/audit-events` | admin | `?limit=1..100`（默认 50）→ 倒序 | 仅 SELECT |
| `*` | `/tenants/:tenantId/sample-items` 及 `/:id` | member | 现有 CRUD | 路由从 `/sample-items` 迁到此处 |

## A6. 关键实现骨架（Part A）

### 请求链

```
AuthenticationGuard 校验 JWT（只验身份，request.user = SessionUser）
TenantGuard：
  1. tenantId = request.params.tenantId；非 uuid → 404（守卫先于 pipe，必须自己校验）
  2. SELECT membership JOIN tenant WHERE membership.tenant_id = tenantId AND membership.user_id = user.id
       AND membership.status = 'active' AND tenant.status = 'active'
     查无 → 404 'Tenant not found'
  3. required = reflector.getAllAndOverride(MinRole, [handler, class]) ?? 'member'
     rank[membership.role] < rank[required] → 403 `Requires the ${required} role`
  4. request.membership = { tenantId, userId, role }
     request.user = { ...request.user, tenantId, role }
AuthorizationGuard 执行 @Can(TenantPolicy, ...)
```

```ts
// apps/api/src/modules/tenants/membership.ts
export const ROLE_RANK: Record<TenantRole, number> = { member: 1, admin: 2, owner: 3 };
export interface Membership { tenantId: string; userId: string; role: TenantRole }
export const MinRole = Reflector.createDecorator<TenantRole>();
export const CurrentMembership = createParamDecorator(
  (_data: unknown, context: ExecutionContext): Membership => context.switchToHttp().getRequest().membership,
);
```

`TenantGuard` 照官方 `OrganizationGuard` 改写（`orgId → tenantId`、`organizations → tenants` + 两个 status 过滤）。

### 身份与 token 解耦

```ts
// tenant-auth.types.ts
export interface SessionUser { id: string; displayName: string | null; avatarKey: string | null; avatarUrl: string | null; createdAt: string }
export type AuthUser = SessionUser & { tenantId?: string; role?: TenantRole }; // TenantGuard 之后才有
```

- `TenantJwtProvider.validate(claims)`：只按 `claims.sub` 查 user（`disabledAt IS NULL`），返回 `SessionUser`；不再比较 `claims.tenantId / role`。
- `TenantAuthRepository.findOrCreateAppleUser`：只建 `users` + `user_identities`，返回 `UserRow`（删除自动建租户分支；保留并发兜底）。
- `TenantAuthService.appleSignIn`：`tokenService.issue(user.id, { method: 'apple' })`。
- `UsersRepository.findAuthUser → findSessionUser`（不 join membership）。
- `TenantPolicy` 不动（`manageMembers` 仍是 owner/admin）。

### 最后 owner 保护（照搬官方 `MembersService`）

```ts
private async lock(tx, actor: Membership): Promise<Membership> {
  await tx.select({ id: tenants.id }).from(tenants).where(eq(tenants.id, actor.tenantId)).for('update');
  // 独立语句：锁等待结束后能看到别人刚提交的变更
  const [current] = await tx.select({ role: memberships.role }).from(memberships)
    .where(and(eq(memberships.tenantId, actor.tenantId), eq(memberships.userId, actor.userId), eq(memberships.status, 'active')));
  if (!current) throw new NotFoundException('Tenant not found');
  if (current.role === 'member') throw new ForbiddenException('Requires the admin role');
  return { ...actor, ...current };
}

private leavesAnOwner(tx) {
  return or(
    ne(memberships.role, 'owner'),
    exists(tx.select({ one: sql`1` }).from(others) // alias(memberships, 'others')
      .where(and(eq(others.tenantId, memberships.tenantId), eq(others.role, 'owner'), ne(others.userId, memberships.userId)))),
  );
}

private manageable(actor: Membership, userId: string) {
  return and(eq(memberships.tenantId, actor.tenantId), eq(memberships.userId, userId),
    actor.role === 'owner' ? undefined : ne(memberships.role, 'owner'));
}
```

`changeRole` / `remove`：事务 → `lock` → 条件 UPDATE/DELETE（升 owner 仅 owner 可做；`leavesAnOwner(tx)`）→ 无行时 `refuse()` 读同锁状态给 404 / 403 / 409 → 有行才写审计。

## A7. 既有代码影响清单（Part A）

| 位置 | 改动 |
| --- | --- |
| `schema/tenants.ts`、`schema/audit-events.ts`（新增）、`index.ts` | 删单租户唯一索引、加 `memberships_user_id_idx`、role 默认 `member`；新增审计表 |
| `schema/schema.spec.ts` | 更新断言 |
| `contracts/tenant-auth.ts` | `tenantAuthUserSchema` 去 `tenantId`/`role` |
| `contracts/tenants.ts` | 新增 `createTenantSchema`、`myTenantSchema`、`updateTenantSchema`、`memberSchema`、`changeMemberRoleSchema`、`auditEventSchema` |
| `modules/tenant-auth/*` | repository / service / jwt provider / types / controller 去租户化；单测同步 |
| `modules/users/users.repository.ts` | `findAuthUser → findSessionUser` |
| `modules/tenants/*` | 新增 guard、`membership.ts`、`tenants.controller/service/repository`、`members.controller/service` |
| `modules/audit/*`（新增） | `audit.ts`、`audit.controller.ts`、`audit.repository.ts` |
| `modules/sample/*` | 路由迁到 `/tenants/:tenantId/sample-items`；三个 guard 顺序 |
| `modules/admin-management/*` | 多成员后 `listUsers` 会重复：按 user 去重、加 `tenantCount`；`findUserById` 返回 `memberships` 数组 |
| `apps/web` 管理台 | `admin-users-panel.svelte`、`admin.spec.ts` 的 `user.tenantId` 改按租户数 / 成员关系展示 |
| `apps/api/test/*.e2e-spec.ts` | `TABLES` 加 `public.audit_events`；登录后先 `POST /tenants` |
| `AGENTS.md` / `README.md` | 更新租户模型、守卫顺序、token 无租户 claim、审计规则 |

## A8. 任务序列（Part A）

### T1 数据模型与迁移
- [ ] 改 `tenants.ts`、新增 `audit-events.ts`、导出；`pnpm db:generate`（核对 `DROP INDEX`）→ `pnpm db:migrate`；更新 `schema.spec.ts`。
- 验收：`pnpm --filter api test -- src/core/database/schema/schema.spec.ts`。

### T2 共享契约
- [ ] 改 `tenant-auth.ts`、`tenants.ts`、`index.ts`。
- 验收：`pnpm check`、`contracts-runtime.spec.ts`。

### T3 身份与 token 去租户化
- [ ] `SessionUser`/`AuthUser` 拆分；`TenantJwtProvider`、`UsersRepository.findSessionUser`、`TenantAuthRepository.findOrCreateAppleUser`（不建租户）、`TenantAuthService.appleSignIn`；更新单测与 `test/tenant-auth.e2e-spec.ts`。
- 验收：首次 SIWA 后 `GET /tenants` 为 `[]`；refresh 后仍可访问。

### T4 TenantGuard 与 sample 迁移
- [ ] `membership.ts`、`tenant.guard.ts`、单测 `tenant.guard.spec.ts`；sample 路由与守卫顺序；更新 `test/sample.e2e-spec.ts`（登录 → `POST /tenants` → `/tenants/:tenantId/sample-items`；跨租户双向 404）。
- 验收：`test/sample.e2e-spec.ts` 通过。

### T5 租户与审计
- [ ] `audit()` helper；`TenantsService`（create / findMine / rename）与 `TenantsController`；`GET /tenants/:tenantId/audit-events`。
- 验收：创建租户后恰 1 条 `tenant.created`；失败事务不落审计。

### T6 成员管理与最后 owner 保护
- [ ] `MembersService`（findAll / changeRole / remove / lock / manageable / leavesAnOwner / refuse）与 `MembersController`。
- [ ] e2e（`test/members.e2e-spec.ts`，真实 PG + 并发）：
  - 10 租户 × 两 owner 同时降级 → 每租户 1 个 200、1 个 409，剩 1 个 owner，审计 1 条；
  - 10 租户 × 三 owner：Ada 移除 Bob 同时 Bob 降级 Ada → 每租户只有一个 2xx；
  - admin 不能改 owner / 授 owner；member 改角色 403。
- 验收：上述通过；临时去掉 `FOR UPDATE` 测试应变红。

### T7 平台管理台、seed、文档
- [ ] admin-management 多成员适配 + Web 面板与测试；`seed.ts` 检查；更新 `AGENTS.md` / `README.md`。
- 验收：`test/admin.e2e-spec.ts`、`pnpm --filter web test`、`pnpm db:reset && pnpm db:seed`。

### T8 全量回归
- [ ] `pnpm check && pnpm lint && pnpm test && pnpm build`；`TEST_DATABASE_URL=... pnpm --filter api test:e2e`。

---

# Part B：danna 扩展包（L2）——做 danna 时再加

以下内容**现在不实现**，写在这里是为了让核心表结构预留空间（`memberships` 加列即可，不改核心）。

## B1. 数据模型增量

```ts
// 新增 stores.ts
export const stores = pgTable('stores', {
  id: uuid('id').defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 100 }).notNull(),
  code: varchar('code', { length: 12 }).notNull(), // 店铺号：6 位数字，全局唯一
  status: varchar('status', { length: 20 }).notNull().default('active'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex('stores_code_idx').on(t.code), index('stores_tenant_created_idx').on(t.tenantId, t.createdAt)]);

// 新增 tenant-credentials.ts
export const tenantCredentials = pgTable('tenant_credentials', {
  id: uuid('id').defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  username: varchar('username', { length: 40 }).notNull(), // 归一化小写
  passwordHash: text('password_hash').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('tenant_credentials_tenant_username_idx').on(t.tenantId, t.username),
  uniqueIndex('tenant_credentials_tenant_user_idx').on(t.tenantId, t.userId),
]);

// memberships 追加一列（null = 全部门店）
storeId: uuid('store_id').references(() => stores.id, { onDelete: 'cascade' }),
```

## B2. danna 的追加接口

| 方法 | 路径 | 角色 | 说明 |
| --- | --- | --- | --- |
| POST | `/tenant/auth/password` | 公开 | `{ storeCode, username, password }` → token pair + user；统一 401；按 `storeCode|username|IP` 限流 10 次/分钟 |
| GET | `/tenants/:tenantId/stores` | member | 可见店铺（`storeId` 非空的成员只见自己的店） |
| POST | `/tenants/:tenantId/stores` | owner | `{ name }` → 生成 6 位数字店铺号；按 `tenants.plan` 配额校验（`free: 1, pro: 5`），超限 403 |
| PATCH | `/tenants/:tenantId/stores/:storeId` | owner | 改名 / 启停 |
| POST | `/tenants/:tenantId/members` | admin | 老板/店长**创建员工账号**：事务内建 `users` + `tenant_credentials` + `memberships(storeId)` + 审计 `member.created`；用户名租户内唯一（409）；admin 只能建 member 且只能指定自己的店铺 |
| POST | `/tenants/:tenantId/members/:userId/password` | admin | 重置密码；`tokenService.revokeAll(userId)`；审计 `member.password_reset` |

**租户关系的写入点就是这个 `POST /tenants/:tenantId/members`**：老板建员工时一次性写 user（身份）+ credential（密码登录）+ membership（归属），和登录完全无关。员工登录只读这三张表。

密码登录解析：`storeCode` → `stores`(active) + `tenants`(active) → `(tenantId, username)` 查凭证并 `PasswordHasher.verify` → user 未禁用 → membership active 且 `storeId` 为空或等于该店 → 签发无租户 claims 的 token。密码哈希用 `@nestjs/authentication` 的 `PasswordHasher`（scrypt，与平台管理员一致），哈希在事务外先算好。

## B3. danna 扩展包任务

- **D1** `stores` + `tenant_credentials` + `memberships.store_id` 迁移；店铺号生成器（6 位数字 + 冲突重试）单测。
- **D2** `StoresService` / `StoresController` + 配额校验；e2e：`free` 建第 2 店 403，升级 `pro` 后可建；member 建店 403。
- **D3** 密码登录 + 限流；e2e：正确/错误密码、未知店铺号、停用成员、店铺范围不符、跨租户同名用户名互不影响、重置密码后旧 session 失效。
- **D4** `POST /members`（创建员工）与密码重置接口；e2e 覆盖「老板建员工 → 员工登录 → 立刻被移除 → 旧 token 404」。

## B4. 范围外（P1/P2）

| 项 | 说明 |
| --- | --- |
| 邀请码（Apple 用户加入现有租户） | 只在「另一个人也用 Apple 登录加入」时需要；复刻官方 `invitations`（哈希 token、一次性） |
| 员工自助改密码 | 需旧密码；无邮箱找回，忘记密码走管理员重置 |
| 多店员工 | 用 `membership_stores` 关联表替代单 `storeId` |
| 订阅 / IAP | 先只做 `plan` + 店铺配额；StoreKit / App Store Server API 后接 |
| 账号注销 / owner 转让 | Apple revoke + 最后 owner 先转让/解散 |
| 按门店的细粒度权限、RLS、durable provider | 用到了再加 |

---

## 测试矩阵（Part A 核心 + 后续 B 追加）

| 场景 | 断言 |
| --- | --- |
| 非成员访问别人租户 URL | 404（members / sample-items / audit-events） |
| 成员访问自己租户 URL + 别人资源 id | 404（WHERE 带 `tenantId`） |
| 非法 uuid 的 tenantId | 404（不是 500） |
| 同一用户属于两个租户 | 同一个 access token 换 URL 各自只看到自己的数据 |
| 角色变更 / 移除后立即生效 | 旧 access token 下一次请求 403 / 404，无需重新登录 |
| 最后 owner 并发降级 | 1 个 200、1 个 409；剩 1 个 owner、1 条审计 |
| 审计归属 | 仅 admin+ 可读；被拒请求不产生条目 |
| （B）店铺号 + 用户名 + 密码登录 | 200 可访问本租户；错误凭证统一 401；范围不符 403 |
| （B）店铺配额 | `free` 第 2 店 403，`pro` 后可建 |