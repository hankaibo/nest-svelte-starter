# iOS App Starter — iOS 客户端补充规格（v0.1）

> 配套后端：`nest-svelte-starter`（本仓库，NestJS 12 + PostgreSQL）。  
> 目标：在 Local First 前提下，为 myhospital、天使排班、danna 等 iOS 应用提供可组合的客户端基础设施。业务模型、页面与业务规则留在各 App。

## 0. 已确认的基线决策

| 决策 | 结论 | 对实现的影响 |
| --- | --- | --- |
| 最低系统 | **iOS 26** | 不需要兼容 iOS 15–25；使用 Xcode 26+ / Swift 6 / SwiftUI / SwiftData / StoreKit 2 / VisionKit，不引入兼容层 |
| 断点续传 | **暂不支持** | 文件只做预签名 PUT 单次上传 + 后台 `URLSession` 重试；失败或 intent 过期后重新创建 intent，整文件重传。规格与验收不包含分片/续传 |
| 成员邀请 | **不进脚手架** | 脚手架只提供 Workspace/Member 只读与角色判断所需的通用能力；邀请、员工账号、店铺授权属于 danna 业务层。后端现有 members 接口保留，不新增邀请接口 |
| 部署形态 | 每个 App 独立后台 | 不引入单后台多 App 的 App/Product 维度；iOS 模板通过配置 `API_BASE_URL` 指向对应 App 的后台 |
| 模板仓库 | 独立仓库 `ios-starter` | 与当前 NestJS 后端仓库分开，通过 `/api/v1` HTTP 契约对接 |
| AI 提取入口 | 各 App 后端业务端点 | 脚手架不新增接收客户端任意 Schema 的通用提取接口；`StarterAI` 提供协议与管线，各 App 提供 endpoint 适配器，服务端仍由 `AiGatewayService` 做配额与模型路由 |
| 布尔权益 | 客户端注册 FeatureCatalog，按后端 plan/limits 判断 | 脚手架暂不新增通用布尔字段；纯客户端能力（主题等）由 App 注册 FeatureID 并按 plan 映射，涉及资源/配额的权益继续由后端强校验 |

## 1. 技术基线

- Xcode 26+，Swift 6 严格并发（默认 `SWIFT_STRICT_CONCURRENCY=complete`），SwiftUI + Observation。
- 最低部署目标：iOS 26。
- 本地持久化：**SwiftData**（`ModelContainer` / `ModelContext`），通过 `LocalStore` 封装；业务模块不直接依赖 `ModelContext`。
- 网络：`URLSession` + `async/await`，统一 `APIClient`（Bearer token 注入、401 自动刷新一次、错误映射）。
- 认证：`AuthenticationServices`（Sign in with Apple）→ 后端换 token；token 存 Keychain。
- 订阅：StoreKit 2（`Product`、`Transaction`、`Transaction.updates`、`AppStore.sync()`）。
- OCR：Vision / VisionKit 本地识别，不把图片上传到第三方 OCR。
- 文件：系统相册/相机选择，预签名 PUT 直传对象存储（本地磁盘或阿里云 OSS）。
- 测试：Swift Testing / XCTest；网络用 `URLProtocol` stub；本地库用内存 `ModelContainer`；StoreKit 用 StoreKit Testing。

## 2. 包结构与依赖方向

```text
ios-starter/
├── Package.swift
├── Packages/
│   ├── StarterCore/        # 配置、DI、日志、错误、Keychain、网络基础
│   ├── StarterData/        # SwiftData 容器、Repository、同步元数据协议、迁移
│   ├── StarterAuth/        # Sign in with Apple、token 会话、游客/登录态切换
│   ├── StarterSync/        # 变更队列、SyncEngine、冲突策略、同步状态
│   ├── StarterBilling/     # StoreKit 2、购买/恢复、后端校验
│   ├── StarterEntitlements/# 套餐/权益模型、hasAccess、数值额度
│   ├── StarterFiles/       # 本地文件、上传/下载、配额展示
│   ├── StarterOCR/         # 图片预处理与本地文字识别
│   ├── StarterAI/          # AI 提取客户端、Schema 验证、任务状态
│   ├── StarterWorkspace/   # 租户/个人租户/成员/角色（可选，只读为主）
│   └── StarterUI/          # 设置、账户、Paywall、通用组件
├── Apps/
│   └── DemoApp/            # 验证登录、同步、订阅、OCR、AI、文件闭环
└── Tests/
```

依赖必须单向：`StarterCore` 无业务依赖；`StarterData` 依赖 Core；`StarterSync` 依赖 Core + Data；`StarterAuth` 依赖 Core + Data；`StarterBilling/Entitlements/Files/OCR/AI/Workspace/UI` 只依赖下层模块，不互相循环。可选模块通过 App 的 `StarterConfiguration` 启用。

## 3. 本地数据与同步元数据

每个可同步业务模型遵循统一约定（SwiftData 模型直接声明字段，便于查询；由协议 `SyncableModel` 约束）：

| 字段 | 作用 |
| --- | --- |
| `id: UUID` | **客户端生成**的主键，离线创建也不变；与后端 `recordId` 一致 |
| `createdAt` / `updatedAt` | 本地业务时间；`updatedAt` 用于展示与冲突辅助，不单独作为同步游标 |
| `serverVersion: Int?` | 上次确认的服务端版本；新本地记录为 `nil`（推送时不带 `baseVersion` 或传 0） |
| `syncState` | `localOnly` / `pendingUpsert` / `pendingDelete` / `synced` / `conflict` |
| `deletedAt: Date?` | 本地软删标记；推送 `operation = delete` 后保留墓碑直到服务端确认 |
| `lastSyncedAt: Date?` | 调试与同步状态展示 |

- `Repository<Model>` 是唯一业务读写入口；内部由 `LocalStore` 事务同时写业务行与 `PendingOperation`（本地离线队列）。
- `PendingOperation` 字段：`idempotencyKey`（客户端生成并持久化，重试保持不变）、`resource`、`recordId`、`operation`、`payload`、`baseVersion`、`createdAt`、`attempts`、`lastError`。
- 客户端游标 `syncCursor` 单独持久化；首次登录后从 `"0"` 拉取，或本地上传全部完成后再拉取，避免把同一批数据当远端变更重复应用。
- 本地模型迁移使用 SwiftData `VersionedSchema` + `SchemaMigrationPlan`；脚手架提供空迁移计划模板，业务 App 追加自己的版本。
- 业务模块只能操作 Repository，不直接调用 `URLSession` 或 `SyncEngine`；同步状态通过 `SyncStateProviding` 暴露给 UI。

## 4. 同步引擎（StarterSync）

### 4.1 流程

1. 本地写（新增/修改/删除）→ 同一事务写 `PendingOperation`。
2. `SyncEngine`（actor）按顺序执行：
   - `push`：按 `resource` 分批（每批 ≤100，遵守后端上限）调用 `POST /api/v1/tenants/:tenantId/sync/push`；
   - 处理 `applied`：把本地行更新为服务端返回的 `version/payload`、`serverVersion`、`syncState = synced`，删除已确认的 `PendingOperation`；
   - 处理 `conflict`：保存服务端 `version/payload`，标记本地行为 `conflict`，交给冲突策略或人工解决；该 `idempotencyKey` 的结果已由服务端缓存，不能修改原操作后复用同一 key；
   - `pull`：`GET /api/v1/tenants/:tenantId/sync/changes?since=<cursor>&limit=200&resources=...`，循环直到 `hasMore == false`；
   - 应用变更：按 `operation` 执行 upsert/delete；本地有未推送修改且遇到远端变更时，按资源冲突策略处理；游标只在整页应用成功后推进。
3. 触发时机：App 启动、网络恢复（`NWPathMonitor`）、进入前台、本地写后 debounce、手动下拉刷新；同一时刻只允许一个同步任务。

### 4.2 冲突策略（按资源注册，不统一 Last Write Wins）

```swift
enum ConflictPolicy {
    case lastWriteWins          // 收藏等可覆盖数据
    case clientWins
    case serverWins
    case merge(merge: (LocalSnapshot, RemoteSnapshot) -> LocalSnapshot) // 收藏/标签合并等
    case manual                 // 进销存、医疗资料等需要用户确认
}
```

- `baseVersion` 不匹配时后端不写业务表并返回当前快照；客户端不得自动用过期 `baseVersion` 无限重试。
- 同一 `idempotencyKey` 只能对应同一条 `resource + recordId + operation`；重试只重发相同 payload。
- 删除采用软删 + 墓碑；拉取到远端 `delete` 时本地标记删除并清理关联缓存，不物理删除同步元数据。
- 进销存类资源建议使用服务端版本强校验 + `.manual`，由业务页面展示冲突双方；排班/收藏采用 `.merge` 或 `.lastWriteWins`。

## 5. 认证与游客数据迁移（StarterAuth）

- 状态机：`guest` / `authenticated(Session)` / `refreshing`；`Session` 包含 `userId`、`accessToken`、`refreshToken`、`accessTokenExpiresAt`，刷新令牌存 Keychain（`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`）。
- Sign in with Apple：拿到 `ASAuthorizationAppleIDCredential.identityToken` 后调用 `POST /api/v1/tenant/auth/apple`，body `{ identityToken, displayName? }`（`displayName` 仅在首次授权时可用）。
- token 刷新：`POST /api/v1/tenant/auth/token/refresh` `{ refreshToken }`；旧 token 轮换后立即覆盖 Keychain，单飞刷新，刷新失败清会话回游客态。
- 登出：`POST /api/v1/tenant/auth/token/revoke`，清理内存会话与 Keychain；**默认保留本地数据**，仅当用户显式选择“退出并清除本地数据”时清空本地库；UI 必须说明当前设备数据是否保留。
- 游客首次登录迁移：
  1. 本地保留原有数据与 `localWorkspaceId`；
  2. 登录成功后调用 `POST /api/v1/tenants/personal` 获取/创建个人租户（幂等，owner）；
  3. 把本地业务记录的归属标记从游客空间改为该 `tenantId`，为每条记录生成稳定 `idempotencyKey`；
  4. 先 push 本地数据，再以 `since = "0"` 拉取远端，避免本地新数据被过早覆盖；
  5. 迁移可重入：记录迁移完成标记，失败后重试不重复创建。
- 多 Workspace / 团队租户（danna 等多店场景）由业务 App 调用 `GET /api/v1/tenants`、`POST /api/v1/tenants` 选择或创建团队租户；脚手架提供租户切换与权限判断，不提供邀请流程。
- 账号注销：`DELETE /api/v1/users/me`（可带 Apple `authorizationCode`）；成功后清空 Keychain、本地库与文件缓存，并回到游客态。

## 6. 订阅与权益（StarterBilling / StarterEntitlements）

- 商品清单：`GET /api/v1/billing/products` 获取 `productId -> plan` 映射；iOS 客户端再用 StoreKit 2 `Product.products(for:)` 获取本地化的价格/周期展示。月付和年付映射到同一 plan，权益一致，仅时长不同。
- 购买：`product.purchase(options: [.appAccountToken(UUID(uuidString: tenantId)!)] )` → 校验 `VerificationResult` → 把 `transaction.jwsRepresentation` 通过 `POST /api/v1/tenants/:tenantId/billing/apple/sync` `{ receipt }` 提交后端 → 以后端返回的 plan/planSource 为准刷新权益缓存。后端按 owner 角色限制 sync/restore，因此购买/恢复需要当前租户 owner 身份。
- 恢复：`AppStore.sync()` → 取当前权益 JWS → `POST .../billing/apple/restore` `{ receipt }`；`restored=false` 时展示“无有效订阅”，不清空本地数据。
- 监听 `Transaction.updates` 处理续订/退款/家庭共享等变化，并调用 sync；App 启动时读取 `GET .../billing/subscription` 与本地缓存对齐。
- 权益模型：`EntitlementEvaluator.hasAccess(to: FeatureID)` + 数值额度（存储字节、AI 月度 token/次数、workspaces/members 上限）。`FeatureID` 由 App 注册；客户端判断仅用于 UI 展示与提前提示，**受保护接口必须由后端再次校验**。
- **权益判断方式（已采纳）**：脚手架暂不新增通用布尔 feature 字段。每个 App 在客户端注册 `FeatureCatalog`（如 `premiumThemes` 映射到 `pro`/`max`），`EntitlementEvaluator` 结合后端返回的 `plan` 与 `limits` 判断；`premiumThemes` 这类纯客户端展示能力不是安全边界，`storageBytes`/`storesMax`/`membersMax`/AI 月度额度等涉及资源的权益必须由后端 `EntitlementService.assertAllowed` 或业务接口强校验。如果后续需要“不发布新版本就按租户开关某功能”，再考虑在 `plans.limits` 中增加通用布尔字段或覆写表。
- 降级/过期：权益变为 `free` 后不删除本地或云端既有数据；上传、AI 调用等新增操作按后端配额返回 403/413 处理。

## 7. 文件存储（StarterFiles）

- 本地：保存原图文件与元数据（id、类型、大小、sha256?、缩略图、本地路径）；文件目录使用 Application Support 并排除 iCloud 备份或按策略配置。
- 云端上传（**无断点续传**）：
  1. `POST /api/v1/tenants/:tenantId/files/upload-intents` 声明 `purpose/contentType/sizeBytes/visibility`，拿到 `intentId`、`uploadUrl`、`headers`、`expiresAt`；
  2. 用后台 `URLSession` 发起单次 PUT，**原样携带返回的 headers（Content-Type / Content-Length）**；不得追加分片或 Range；
  3. 成功后 `POST /api/v1/tenants/:tenantId/files/upload-intents/:intentId/complete` 确认入账；重复确认幂等；
  4. 失败（网络/超时/intent 过期/确认失败）：保留本地原图，重新创建 intent 并整文件重传；UI 展示“重试”而非“继续上传”；
  5. 单文件 ≤50 MiB，类型限 JPEG/PNG/WebP/HEIC，intent 10 分钟有效。
- 本地状态：`localOnly` / `uploading` / `uploaded` / `failed`；上传队列持久化，App 重启可恢复未完成任务（重新创建 intent）。
- 下载/查看：`GET /api/v1/tenants/:tenantId/files/:id/url` 获取短时签名 URL（私有）或公网 URL（public），本地缓存按 LRU 清理。
- 配额展示：读取 `GET /api/v1/tenants/:tenantId/usage`（已用/限额/套餐），区分本地缓存大小与云端已用空间；超限提示来自后端 413 `QUOTA_EXCEEDED`。

## 8. OCR 与 AI 提取（StarterOCR / StarterAI）

### 8.1 处理管线

`图片选择/拍摄 → 预处理（方向、压缩、裁剪）→ 本地 OCR（文本行 + 位置 + 置信度）→ 调用 AI 提取 → JSON Schema/Decodable 校验 → 预览编辑 → 用户确认 → Repository 保存`

- `StarterOCR`：输入 `UIImage/Data/URL`，输出 `OCRDocument { pages: [OCRPage { lines: [OCRLine { text, boundingBox, confidence }] }] }`；支持多图；识别失败返回 typed error，不自动上传原图。
- `StarterAI`：`AIExtractionClient.extract(feature:schema:documents:options:)`；`schema` 由业务 App 提供（`JSONSchema` 或 `Codable` 元类型），客户端解析为业务 DTO 前做结构校验；不合法响应进入 `.failed` 并允许重试/重新拍摄。
- 处理状态本地持久化：`captured → recognizing → analyzing → review → saved` / `failed`（可重试）；不依赖服务端任务表。
- **后端入口（已采纳）**：不新增“客户端传任意 Schema”的通用提取接口。每个 App 的 NestJS 业务模块提供自己的提取端点（例如 `POST /api/v1/tenants/:tenantId/medical-documents/extract`），内部调用 `AiGatewayService.run` 完成 feature 路由、配额校验与记账；提示词、Schema 与业务校验留在该 App 的后端。iOS 的 `StarterAI` 定义统一的 `AIExtractionClient` 协议与处理管线，各 App 注入一个薄的 endpoint 适配器（请求体把 OCR 文本/业务选项映射到业务端点，响应解码为该 App 的 DTO），不把业务提示词写进 iOS 通用包。
- **现状说明**：`AiGatewayService.run` 目前是模块级同步服务，没有通用租户 HTTP 入口；按上述方案无需在脚手架后端补通用 Schema 端点，各 App 在自身业务模块加端点即可。
- 隐私：医疗资料等敏感图片默认本地保存与本地 OCR；仅在用户触发 AI 时发送 OCR 文本或按业务规则发送图片；服务端已有文件独立删除、账号导出与注销清理，iOS 对应提供删除确认与本地清理。

## 9. 可选模块边界

| 模块 | 脚手架提供 | 留在业务 App |
| --- | --- | --- |
| Workspace / Member | 租户列表/切换、member 列表、角色判断、个人租户幂等开通 | 成员邀请、员工用户名/密码登录、店铺授权规则（danna） |
| Themes | 通用主题注册/切换/持久化接口、`premiumThemes` 权益判断钩子 | 具体主题样式与主题资源（天使排班） |
| Settings | 账户、订阅、存储用量、同步状态、诊断日志、数据导出/注销入口 | 业务设置项 |
| Observability | 结构化日志、错误类型、最近同步/上传/AI 诊断信息 | 业务埋点与第三方监控接入 |

## 10. 与现有后端接口映射

| 能力 | 后端接口（当前仓库，前缀 `/api/v1`） | iOS 模块 |
| --- | --- | --- |
| Apple 登录 / 刷新 / 登出 | `POST /tenant/auth/apple`、`POST /tenant/auth/token/refresh`、`POST /tenant/auth/token/revoke`、`GET/PATCH /tenant/auth/me` | StarterAuth |
| 个人租户 / 团队租户 | `POST /tenants/personal`、`GET /tenants`、`POST /tenants`、`PATCH /tenants/:tenantId` | StarterWorkspace |
| 成员与角色（只读/管理基础） | `GET/PATCH/DELETE /tenants/:tenantId/members[/:userId]` | StarterWorkspace（邀请不包含） |
| 同步 | `GET /tenants/:tenantId/sync/changes`、`POST /tenants/:tenantId/sync/push` | StarterSync |
| 订阅 | `GET /billing/products`、`GET /tenants/:tenantId/billing/subscription`、`POST .../apple/sync`、`POST .../apple/restore` | StarterBilling |
| 配额/用量 | `GET /tenants/:tenantId/usage` | StarterEntitlements / StarterFiles |
| 文件直传 | `POST /tenants/:tenantId/files/upload-intents`、`POST .../:intentId/complete`、`GET .../files`、`GET .../files/:id/url`、`DELETE .../files/:id` | StarterFiles |
| 账号导出/注销 | `GET /users/me/export`、`DELETE /users/me` | StarterAuth / Settings |
| AI 提取 | 目前无通用租户 HTTP 路由；由各 App 业务控制器调用 `AiGatewayService` 暴露（见 §8） | StarterAI（endpoint 可配置） |

## 11. DemoApp 验收清单（MVP + 第二阶段）

- 游客：不登录可新增/编辑/删除演示条目，杀进程后数据仍在；无网络仍可操作。
- 登录：Sign in with Apple 成功 → 自动调用 `/tenants/personal` → 本地游客条目迁移并上传 → 第二台设备登录后拉取到相同数据。
- 同步：离线新增 → 恢复网络自动 push；同一记录在两台设备修改 → 返回冲突并按配置策略处理；删除后另一台设备收到墓碑；重复 push 不产生重复记录。
- 订阅：使用 StoreKit Testing 购买月付/年付 → 后端同步 plan → 解锁对应权益；恢复购买成功/无订阅状态正确；过期后降级且数据保留。
- 文件：拍照 → 本地原图 → 创建 intent → 单次 PUT → complete → 配额更新；模拟上传失败后重新创建 intent 重传（不包含断点续传）。
- OCR/AI：选图 → 本地 OCR 文本 → 配置 Schema 得到结构化结果 → 预览编辑确认 → 保存为本地业务数据；校验失败可重试。
- 账号：退出登录保留本地数据；注销账号后 Keychain、本地库和缓存清空，后端数据按现有删除接口处理。

## 12. 暂不做 / 后续按需评估

1. 通用 Schema 提取端点（客户端传任意 Schema）：暂不做，避免业务提示词与安全校验脱离 App 后端控制；如果未来多个 App 的提取端点高度相似，再抽“统一请求/响应信封”或服务端提取器注册。
2. 后端通用布尔权益字段 / 按租户功能开关：暂不做；当前用客户端 `FeatureCatalog` + 后端 `plan/limits`，需要热开关时再引入。
3. 断点续传/分片上传：暂不做，按 §7 的重新创建 intent 重传方案。
4. 成员邀请与员工账号体系：留在 danna 业务层，不进入脚手架。
