# 历史设计 / 计划文档索引

这里的文档记录脚手架的阶段性实现过程，属于**历史记录**；代码行为与命令以当前代码、`README.md` 与 `AGENTS.md` 为准。端口等默认值已同步为 API `3000` / Web `5173`。

## Plans

| 文档 | 主题 |
| --- | --- |
| [2026-12-23-admin-authz.md](./plans/2026-12-23-admin-authz.md) | 管理端授权与审计 |
| [2026-12-23-db-reset.md](./plans/2026-12-23-db-reset.md) | 数据库 reset 脚本 |
| [2026-12-24-ios-saas-scaffold.md](./plans/2026-12-24-ios-saas-scaffold.md) | iOS SaaS 脚手架总体计划 |
| [2026-12-24-multi-tenant-membership-p0.md](./plans/2026-12-24-multi-tenant-membership-p0.md) | 多租户多成员 P0 |
| [2026-12-24-platform-services-plan.md](./plans/2026-12-24-platform-services-plan.md) | 平台服务（权益/文件/AI/账号/同步） |
| [2026-12-24-storage-upload.md](./plans/2026-12-24-storage-upload.md) | 文件存储与直传 |
| [2026-12-24-web-error-handling.md](./plans/2026-12-24-web-error-handling.md) | Web 错误处理 |

## Specs

| 文档 | 主题 |
| --- | --- |
| [2026-12-23-admin-authz-design.md](./specs/2026-12-23-admin-authz-design.md) | 管理端授权与审计设计 |
| [2026-12-23-db-reset-design.md](./specs/2026-12-23-db-reset-design.md) | 数据库 reset 设计 |
| [2026-12-24-storage-upload-design.md](./specs/2026-12-24-storage-upload-design.md) | 文件存储与直传设计 |
| [2026-12-24-web-error-handling-design.md](./specs/2026-12-24-web-error-handling-design.md) | Web 错误处理设计 |
| [2026-12-25-ios-client-design.md](./specs/2026-12-25-ios-client-design.md) | iOS 客户端脚手架设计（已拆分为独立仓库 `ios-starter`） |

## 安全与并发加固（2026-12-25）

本轮审计修复没有单独新增 spec，行为约定已直接写入 `README.md` 与 `AGENTS.md`：管理员登录锁定与 `tokenVersion` 失效、强密码策略、seed 密码加固、旧头像平铺路由回查 DB、AI 配额预占/对账、同步记录级 advisory lock 与幂等 `requestHash`、默认端口回退 3000/5173。

2026-12-25 第二轮复核修复同样直接落在文档中：同步 push 改为逐条独立事务并返回 `status: failed` 隔离毒丸（客户端死信、发送前冻结幂等键、REST 先 `lockRecord` 统一锁顺序）；AI 预留预算纳入输入 token 估算并新增 pending 事件与超时预占回收任务；Apple 撤回非阻塞并在临时失败时通过加密 outbox 异步重试；平台管理员新增 `superadmin` 角色、平台审计、事务治理锁、统一 401 登录与管理员治理 UI；新增头像索引、直传 staging→final move 防 TOCTOU、按管理员 ID 限流；迁移 `0010_flippant_jane_foster.sql`。
