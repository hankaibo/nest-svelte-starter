# 通用平台服务：权益与配额 / 空间服务 / AI 网关

> 适用：danna（商户，衣物图片 + 购物单 AI 解析）、myhospital（个人，病历照片 + AI 病程归组）、排班 app（个人）。
> 前置：`2026-12-24-multi-tenant-membership-p0.md` 的 Part A（租户内核）。
> 这里只设计各 app 共用的“平台能力”，各 app 自己的业务接口（如“解析购物单”“归组病程”）放在各自模块，只调用平台服务。

---

## 0. 边界与约定

1. **一套代码模块，每个 app 独立部署 + 独立数据库**。不做一个实例里塞多个 app（数据隔离、崩溃半径、App Store 工程边界都更简单）。如以后确需合并，再给各表加 `app_id`。
2. **所有配额、用量、订阅都挂在 `tenantId` 上**：
   - danna：商户 = tenant。
   - myhospital / 排班 app：**一人一个个人租户**（首次 SIWA 登录自动建个人 tenant，owner 只有自己），业务数据、图片、AI 用量都归这个 tenant。这样三个 app 共用同一套平台模块，业务代码不区分“个人还是商户”。
3. **权益（plan）→ 限制（limits）→ 用量（usage）** 三者分开：plan 是套餐，limits 是数字上限，usage 是实时消耗；业务代码只问 `EntitlementService`。
4. 当前仓库已有 `Storage`（local/oss 两种 disk + 公共读取）与 outbox、health、swagger、throttler；现有 `files` 模块**无元数据、无归属、无配额、全部公开读**，本次要升级为 `files v2`（见 §2）。

---

## 0.5 官方包借力清单（已核实 npm / 文档）

能借官方的就不手写：

| 需要的能力 | 官方包 | 怎么用 | 仍需自研的薄层 |
| --- | --- | --- | --- |
| AI 调用：模型注册、超时/重试/回退、结构化输出、用量回调、单次预算 | **`@nestjs/ai`** 1.1.0（基于 AI SDK `ai` 7，配 `@nestjs/resilience`、`@ai-sdk/openai-compatible`） | `AiModule.forRootAsync()` 工厂里从 DB 表建模型（官方文档就是 DB 配置 provider 的示例）；`AiService.generateText / generateObject`；`onUsage` 每次回答回调；`generateObject` + Zod 校验；测试用 `@nestjs/ai/testing` 的 `FakeModel` | `ai_providers` / `ai_features` 表与加密、feature→模型映射、调用前配额判定、`onUsage` 落 `ai_usage_events` + 月度计数、管理接口 |
| 私有文件签名 URL、流式读取、客户端直传 | **`@nestjs/storage`** 1.0.0（已在用；S3 原生 presign，LocalDisk 配 `signedUrls`） | `disk.signedUrl(key, { expiresIn })`、`disk.signedUpload()`；`serveSignedUrl(disk, …)`、`receiveSignedUpload(disk, …)`；`serveFile`（已在用） | `files` 元数据表、`tenant_usage` 账本、配额判断、可见性策略、`purpose` 列表 |
| 限流 / 定时 / 事件 / 健康检查 | `@nestjs/throttler`、`@nestjs/schedule`、`@nestjs/outbox`（已在用）；`@nestjs/event-emitter`、`@nestjs/terminus`（需要再加） | — | — |
| 套餐 / 配额 / 用量账本 / 计费 | **无官方包**（npm 查 `@nestjs/quota`、`billing`、`subscription`、`usage`、`metering`、`entitlements` 均 404） | — | 全部自研，按 §1.2 / §3.2 的薄表 |

新增依赖（P3 时安装）：`@nestjs/ai`、`@nestjs/resilience`、`ai`（AI SDK 7）、`@ai-sdk/openai-compatible`（OpenAI / DeepSeek / 通义 / 豆包方舟等兼容端点；用 Claude 原生再加 `@ai-sdk/anthropic`）。`@nestjs/ai` 要求 Node ≥ 22（本仓库 ≥ 24），Zod ≥ 4.2（仓库 4.3.6，满足）。

---

## 1. 通用能力清单

| 模块 | 状态 | 解决什么 |
| --- | --- | --- |
| 身份 / 租户 / 成员 / 审计 | Part A 规划中 | 登录、归属、角色、审计 |
| **权益与配额**（plan / limits / usage） | 本计划 §1.2 | 套餐映射、限额判定、用量汇总 API |
| **空间服务 files v2** | 本计划 §2 | 文件元数据、归属、公开/私有、存储配额 |
| **AI 网关** | 本计划 §3 | 后台配置 provider key、统一调用、token/次数计量、月度配额 |
| **管理后台扩展** | 本计划 §4 | 管理套餐/配额覆写/AI key（脱敏）/查看用量 |
| 账号注销与数据导出 | P1 | App Store 要求 + 敏感数据合规 |
| 订阅支付（Apple IAP / 线下手动） | Part C（下一份） | 只改 `tenants.plan`，不碰上面任何模块 |
| 推送（APNs）、定时任务 | 已有 schedule / 以后加 | — |

### 1.2 权益与配额模型

```ts
// 套餐与 limits 用 DB 表 + 代码默认值 seed，管理后台可改
plans: {
  code: varchar(40) pk,            // 'free' | 'pro' | 'max'
  name: varchar(80),
  limits: jsonb,                   // { storageBytes, aiMonthlyTokens, aiMonthlyCalls, storesMax, membersMax }
  active: boolean default true,
  createdAt, updatedAt
}

tenants.plan -> plans.code          // 已有字段 plan varchar(40) default 'free'
tenant_quota_overrides: {            // 手工加量（内测、补偿、线下大客户）
  tenantId, key, value: bigint, note, expiresAt?
}
```

- `PLAN_LIMITS` 默认值（示例，代码常量，启动时 upsert 到 `plans`）：

| 套餐 | `storageBytes` | `aiMonthlyTokens` | `storesMax`（danna 用） |
| --- | --- | --- | --- |
| free | 200 MiB | 50,000 | 1 |
| pro | 20 GiB | 2,000,000 | 5 |
| max | 200 GiB | 20,000,000 | 不限（null） |

- `EntitlementService`：
  - `getLimits(tenantId)` = plan.limits 叠加未过期的 overrides。
  - `assertAllowed(tenantId, { kind: 'storage', addBytes } | { kind: 'aiTokens' } | { kind: 'stores' })`：超限抛 `403 { code: 'QUOTA_EXCEEDED', resource }`。
  - 降级 / 过期策略：**不删数据、不砍已有用量**；只禁止新增（上传 / AI 调用 / 建店），读取与删除正常。前端展示升级提示。
- 用量读取统一接口：`GET /tenants/:tenantId/usage` → `{ storage: { usedBytes, limitBytes }, ai: { month, tokens, calls, limitTokens }, plan: 'pro', periodEnd? }`。

---

## 2. 空间服务（files v2）

### 2.1 现状与目标

现状（`modules/files`）：`POST /files` 只验登录、直接写 disk；`GET /files/:key` 公开读；无 DB 记录、无租户归属、无配额。danna 的衣物图、myhospital 的病历照都不应公开可读，且需要按订阅配额限制。

目标：每个文件有归属（tenant / 上传人 / 用途）、有大小账本、可公开或私有、按套餐限空间。

### 2.2 数据模型

```ts
files: {
  id: uuid pk,
  tenantId: uuid notNull -> tenants.id (cascade),
  uploadedBy: uuid -> users.id (set null),
  key: varchar(255) notNull,          // storage disk 的 key（UUID）
  sizeBytes: bigint notNull,
  contentType: varchar(80) notNull,
  sha256: varchar(64),                // 可选：去重/完整性
  purpose: varchar(40) notNull,       // app 自定义：'clothing' | 'medical_visit' | 'avatar' ...
  visibility: varchar(10) notNull default 'private', // private | public
  status: varchar(10) notNull default 'active',      // active | deleted（软删）
  createdAt, deletedAt
}
// index: (tenantId, status), (tenantId, purpose, createdAt)

tenant_usage: {
  tenantId: uuid pk -> tenants.id,
  storageBytes: bigint notNull default 0,   // = SUM(files.sizeBytes where active)
  updatedAt
}
```

- `tenant_usage.storageBytes` 与文件写入/删除**同事务**增减（`UPDATE ... SET storage_bytes = storage_bytes + delta`），避免每次上传都全表 SUM。
- 偏离一致性时的修复任务（每天一次）：按 `files` 重算回写。

### 2.3 上传 / 删除流程

- 上传（`POST /tenants/:tenantId/files`，multipart，`@MinRole('member')`）：
  1. 进入拦截器前/控制器最前：`tenant_usage.storageBytes < limit` 否则直接 413 `QUOTA_EXCEEDED`（快速失败）。
  2. 落盘限制：单文件上限（配置，如 10 MiB）、字节签名白名单扩充 **HEIC/HEIF**（iOS 照片常见）+ JPEG/PNG/WebP；不接受 SVG。
  3. 写对象到磁盘（私有文件放 `private/` 前缀，不交给 CDN）。
  4. 事务：insert `files` + `UPDATE tenant_usage += size` 并复查不超限；超限或 DB 失败则删除刚写入的对象并抛 413。
  5. 返回 `{ id, purpose, contentType, sizeBytes, visibility, createdAt }`（私有不返回公开 URL）。
- 删除（`DELETE /tenants/:tenantId/files/:id`）：事务内软删 + 减计数；对象删除放 outbox 消费者（失败可重试，不影响配额释放）。
- 读取（签名全部交给 `@nestjs/storage`，不手写 HMAC）：
  - `public`：返回 `disk.url(key)`（CDN / 公开 URL，沿用现有公开读能力，仅限 public 文件）。
  - `private`：`GET /tenants/:tenantId/files/:id/url` 返回 `disk.signedUrl(key, { expiresIn: '10m' })`。
    - OSS / S3 disk **原生 presign**，无需额外配置；
    - LocalDisk 需在 `storage.module.ts` 增加 `signedUrls: { baseUrl: 'https://<host>/api/v1/files/content', keys: [FILE_SIGNING_SECRET（≥32 字符）] }`，再由 `GET /files/content` 路由调 `serveSignedUrl(disk, { req, res })` 验签并流式返回；`keys` 是数组，新 key 放首位、旧的保留到过期，支持轮换。默认 15 分钟，最长 7 天。
    - 响应走 `private` 缓存策略，不经过 CDN。
  - 列表 `GET /tenants/:tenantId/files?purpose=&cursor=` 只返回元数据。
  - 可选（P2 之后）：弱网/大文件改客户端直传 —— `disk.signedUpload(key, { contentType, contentLength, expiresIn })` 返回预签名 PUT（S3 原生；Local 用 `receiveSignedUpload` 路由），传完回调后端写 `files` 并记账。

### 2.4 API 清单

| 方法 | 路径 | 角色 | 说明 |
| --- | --- | --- | --- |
| POST | `/tenants/:tenantId/files` | member | multipart `file` + `purpose` + `visibility`（member 默认只能 private，public 需 admin+ 或按 app 配置） |
| GET | `/tenants/:tenantId/files` | member | 列表（`purpose`、游标分页），不含私有内容 |
| GET | `/tenants/:tenantId/files/:id/url` | member | public → CDN URL；private → 短时签名 URL |
| DELETE | `/tenants/:tenantId/files/:id` | 上传者或 admin | 软删 + 释放配额 |
| GET | `/tenants/:tenantId/usage` | member | 存储 + AI 用量汇总 |

旧的 `POST /files` / `GET /files/:key`：本次直接替换（脚手架阶段无历史包袱）；`avatar` 走 `files` 私有 + 头像 URL 签名或保持独立头像端点。

---

## 3. AI 网关（key 配置 + 调用 + 用量）

### 3.1 目标

- 平台管理员在管理后台**配置 provider key 与模型**（不写死在代码/环境变量，可轮换、可多套）。
- 各 app 的业务代码只声明“功能”（feature），统一经 `AiService.run()` 调模型；**API key 永不下发到客户端**。
- 每次调用记账：次数、prompt/ completion tokens、模型、耗时、状态、所属租户/用户/功能；按月按租户做配额。
- AI 调用失败、被配额拦截也记账（状态不同），便于对账与排查。

### 3.2 数据模型

```ts
ai_providers: {
  id: uuid pk,
  name: varchar(60) notNull,             // 展示名，如「主力 OpenAI」
  kind: varchar(30) notNull,             // 'openai-compatible' | 'anthropic' | 'doubao'(方舟) ...
  baseUrl: varchar(255) notNull,
  apiKeyCiphertext: text notNull,        // AES-256-GCM 加密，密钥来自 env AI_KEY_ENCRYPTION_SECRET（32 字节）
  apiKeyLast4: varchar(4),               // 列表展示用
  enabled: boolean default true,
  createdAt, updatedAt
}

ai_features: {
  code: varchar(60) pk,                  // 'receipt_parse' | 'medical_episode_group' ...
  providerId: uuid -> ai_providers.id,
  model: varchar(80) notNull,
  maxOutputTokens: int,
  timeoutMs: int default 30000,
  enabled: boolean default true
}

ai_usage_events: {                       // append-only 账本
  id: uuid pk,
  tenantId: uuid notNull,
  userId: uuid,
  feature: varchar(60) notNull,
  provider: varchar(60), model: varchar(80),
  status: varchar(20) notNull,           // 'ok' | 'error' | 'quota_denied'
  inputTokens: int default 0, outputTokens: int default 0, totalTokens: int default 0,
  latencyMs: int, requestId: varchar(80), errorCode: varchar(60),
  createdAt
}
// index: (tenantId, createdAt), (tenantId, feature, createdAt)

ai_usage_counters: {                     // 当月累计，配额判定用
  tenantId, period char(7),              // 'YYYY-MM'
  feature: varchar(60) default '*',      // 合计行用 '*'
  calls: int, totalTokens: bigint, inputTokens: bigint, outputTokens: bigint,
  primary key (tenantId, period, feature)
  updatedAt
}
```

- 加密：`AES-256-GCM`，每次保存随机 IV，`AI_KEY_ENCRYPTION_SECRET` 只放 env；解密的 key 只在调用瞬间存在于内存，不写日志、不进异常 message。
- 管理接口只返回 `{ id, name, kind, baseUrl, apiKeyLast4, enabled }`。

### 3.3 实现方式：官方 `@nestjs/ai` + 薄治理层

**模型注册（启动时从 DB 读）**——官方文档给出的 DB 配置 provider 示例：

```ts
AiModule.forRootAsync({
  isGlobal: true,
  imports: [AiProvidersModule],
  inject: [AiProvidersService],
  useFactory: async (providers: AiProvidersService) => {
    const rows = await providers.loadEnabled(); // ai_features JOIN ai_providers
    const models = Object.fromEntries(rows.map((row) => [
      row.featureCode, // 'receipt_parse' / 'medical_episode_group'，其中一个必须是 'default'
      {
        model: createOpenAICompatible({ name: row.name, baseURL: row.baseUrl, apiKey: decrypt(row.apiKeyCiphertext) })(row.model),
        maxOutputTokens: row.maxOutputTokens,
        timeout: row.timeoutMs,
        pricing: row.pricing, // 可选：按每百万 token 计价，用于 cost
      },
    ]));
    return { models, defaults: { retry: { attempts: 2 } } };
  },
})
```

- 工厂只跑一次：**改 key / 换模型后重启进程生效**（单实例 PM2 reload 即可，管理端提示“重启后生效”）。需要热轮换时再走官方给的“调用时临时 build model 传 `model` 参数”路径（代价是该模型没有自身的 timeout / retry / pricing 设置）。
- 超时、重试、回退（`fallback: 'default'`）、结构化输出（`generateObject({ schema })`，Zod 直接复用仓库现有 4.x）、单次 `budget`（`maxTokens` / `maxCost`）都由官方包提供；错误类型 `AiModelError` / `AiOutputError` / `AiBudgetExceededError` 用异常过滤器映射（模型不可用 503、配额 403、输出不合法 422 或业务降级）。
- `onUsage` 事件包含：`label`、`model { name, provider, modelId }`、`usage { inputTokens, outputTokens, totalTokens, cachedInputTokens, reasoningTokens }`、`cost`、`durationMs`、`fallback`、`attempt`——正好落 `ai_usage_events`。
- 测试用 `@nestjs/ai/testing` 的 `FakeModel`：e2e 不联网、不花钱。

**薄治理层（仍需自研的部分）**——`@nestjs/ai` 只管“怎么调”，下面这些自己做：

```ts
// AiGatewayService
async run({ tenantId, userId, feature, label, schema, prompt, instructions, maxOutputTokens }) {
  1. ai_features[feature] 不存在/停用 → 503
  2. 读 ai_usage_counters 当月 '*' 行；totalTokens >= limit(aiMonthlyTokens)
       → 写 status='quota_denied' 事件 → 403 QUOTA_EXCEEDED
  3. this.ai.generateObject({ model: feature, label, schema, prompt, instructions,
       maxOutputTokens, budget: { maxTokens: 20_000 },
       onUsage: (event) => this.meter.record({ tenantId, userId, feature, event }) })
  4. onUsage 里写 ai_usage_events + upsert ai_usage_counters（feature 与 '*' 两行）；
     官方保证 onUsage 抛错只记日志、不影响调用，记账失败不阻断业务
  5. 捕获 AiModelError / AiBudgetExceededError → 记 status='error' 事件（有 usage 则记）→ 映射 HTTP 错误
  6. 返回 { object, usage }
}
```

- `ai_features.code` 直接作为模型名；官方要求注册表至少有一个 `default`，否则启动失败——seed 里保证。
- 官方不使用 `onUsage` 时也可在 `defaults.onUsage` 全局限定，再按 `label` 区分 feature；但按租户记账用**调用级闭包 `onUsage`** 最直接。
- **限流**：AI 接口按 `tenantId` 加 throttler（如 10 次/分钟），避免单租户打满 key 配额。
- **调用方**：各 app 自己的业务端点里调用（非通用路由）：
  - danna：`POST /tenants/:tenantId/ai/shopping-lists:parse`（feature `receipt_parse`）
  - myhospital：`POST /tenants/:tenantId/ai/medical-visits:group`（feature `medical_episode_group`，多图输入；prompt 与输入组织属于 app 代码）
  - 业务端点先校验业务数据权限，再调 `AiGatewayService.run()`。
- **异步化（P1）**：多图分析等长任务走 outbox 队列 + 任务表，App 轮询结果；用量仍由 `AiGatewayService` 记。

### 3.4 管理接口（平台管理员域，AdminAuthGuard）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET / POST / PATCH | `/admin/ai-providers`、`/admin/ai-providers/:id` | key 只写不读；输出脱敏；支持 enabled、轮换 key |
| POST | `/admin/ai-providers/:id/test` | 发一次最小请求验证 key 可用 |
| GET / PUT | `/admin/ai-features`、`/admin/ai-features/:code` | 功能 → provider/model 映射 |
| GET | `/admin/tenants/:id/usage` | 存储 / AI 月度用量 |
| PUT | `/admin/tenants/:id/plan`、`/admin/tenants/:id/quota-overrides` | 改套餐、手工加量（记录审计） |

租户侧：`GET /tenants/:tenantId/usage` 展示剩余空间、本月 AI 用量。

---

## 4. 入库任务序列

### P1 权益与配额（先做，后面两个都依赖它）
- [x] `plans`、`tenant_quota_overrides` 表 + `PLAN_LIMITS` seed；`tenants.plan` 引用校验。
- [x] `EntitlementService`（getLimits / assertAllowed / getUsage）+ 单测。
- [x] `GET /tenants/:tenantId/usage`；管理端改 plan / 覆写配额。
- 验收：超限抛 `QUOTA_EXCEEDED`；override 生效；降级后旧数据可读可删不可新增。

### P2 空间服务 files v2（读取用官方 `@nestjs/storage` 签名 URL）
- [x] `files`、`tenant_usage` 表；迁移。
- [x] `storage.module.ts`：LocalDisk 增加 `signedUrls: { baseUrl, keys }`（S3Disk 原生 presign，不用配）。
- [x] 上传（配额预检 + multer 限大小 + HEIC 白名单 + 事务记账 + 失败回滚删对象）、列表、删除（软删 + outbox 清理）。
- [x] private 读取：`disk.signedUrl()` + `serveSignedUrl()` 路由（不手写 HMAC）。
- [x] 每日重算 `tenant_usage` 的修复任务。
- [x] e2e：超过配额上传 413；删除后配额恢复；private 文件未签名访问 403/404；签名过期 403；跨租户取文件 404；public 文件走公开 URL。
- 验收：danna 衣物图、myhospital 病历照都能用同一套接口（`purpose` 不同）。

### P3 AI 网关（官方 `@nestjs/ai` + 薄治理层）
- [x] 安装 `@nestjs/ai @nestjs/resilience ai @ai-sdk/openai-compatible`；`AiModule.forRootAsync` 从 `ai_providers`/`ai_features` 表建模型（至少一个 `default`）。
- [x] `ai_providers`（加密/脱敏）、`ai_features`、`ai_usage_events`、`ai_usage_counters` 表。
- [x] `AiGatewayService.run`（配额 → `AiService.generateObject/generateText` → `onUsage` 落账本与月度计数 → 错误映射）；**不写** provider HTTP、超时/重试/回退、token 解析。
- [x] 管理端 provider/feature CRUD + test（test 可用临时构建的 provider 发最小请求）；租户用量接口。
- [x] e2e 用 `@nestjs/ai/testing` 的 `FakeModel`：成功记账 tokens/cost；`AiModelError` 记 error；配额用尽 → 403 quota_denied；key 不出现在任何响应/日志；并发调用计数不丢。
- 验收：danna / myhospital 各自业务端点调用 `AiGatewayService.run` 即可；改 key 重启后生效。

### P4 账号注销与导出（合规，可与 P2/P3 并行）
- [x] 删除用户：撤销 Apple token（若有）、`revokeAll`、删文件对象（outbox）、删个人租户数据或转交。
- [x] 数据导出（我的文件列表 + 业务数据 JSON）。

### P5 管理台完善（真实接口替换占位卡片）
- [x] 后端 `modules/admin-insights`：`GET /admin/files`（跨租户文件列表 + 全局容量摘要）、`GET /admin/audit-logs`（审计日志筛选）、`GET /admin/events`（Outbox 待投递/重试/死信/inbox 概况）。
- [x] Web 管理台：`AdminFilesPanel`、`AdminAuditPanel`，dashboard 改为标签页（运营概览/租户与用户/AI 网关/文件存储/审计与事件），移除 `CONSOLE_PLACEHOLDER_SECTIONS` 占位。
- [x] e2e、组件单测、README/AGENTS 文档。
- 验收：管理台所有分区均接入真实接口，无占位卡片与假指标。

---

## 5. 三个 app 的映射

| 能力 | danna | myhospital | 排班 app |
| --- | --- | --- | --- |
| 租户 | 商户 tenant | 个人 tenant（自动建） | 个人 tenant（可选） |
| 空间用途 | `purpose='clothing'`，private；店长/老板可见 | `purpose='medical_visit'`，private，仅本人 | 不需要 |
| AI feature | `receipt_parse` | `medical_episode_group` | 不需要 |
| 套餐限额 | 空间 + 门店数 `storesMax` | 空间 + AI tokens | 免费基础 |

---

## 6. 明确不做

- 不手写 provider HTTP 调用、超时/重试/回退、token 解析（用 `@nestjs/ai`）。
- 不手写文件签名 URL 的 HMAC 与流式读取（用 `@nestjs/storage` 的 `signedUrl` / `serveSignedUrl`）。
- 自研模型/OCR 管线（先用现成多模态模型；成本敏感时再在 app 侧加 OCR 预处理省 token）。
- 按文件/按 feature 的独立配额（统一 tenants 级；确需再加 `purpose` 维度）。
- 跨 app 共享账号（各自部署独立用户体系）。
- AI 输出内容审核（作为 app 侧业务规则，P2 再说）。
- 用量计费对账（先记账，手动核对套餐即可）。