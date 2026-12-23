# `pnpm db:reset` 设计（短版）

## 意图

本地开发需要一个可重复执行、不会误伤生产环境的“清空并重建”命令，用来在改 schema / 测种子数据后快速回到干净状态。

## 目标 / 非目标

- 目标：清空业务表与 outbox 数据，保留表结构与迁移记录，并自动补齐未执行的迁移。
- 非目标：不删除数据库或 schema，不删除 `public.migrations` / `nest_outbox.migrations`，不刷新种子数据（仍由 `pnpm db:seed` 单独执行）。

## 约束

- 沿用 `seed.ts` 的 `.env` 加载方式与 `DATABASE_URL`。
- 生产环境默认拒绝执行；只有显式设置 `ALLOW_DB_RESET=true` 才允许。
- 执行时打印目标数据库名，避免连错库。

## 方案对比

1. **TRUNCATE 所有数据 + 跑 migrations（采用）**：保留表结构/迁移历史，只需要普通连接权限，和 e2e 的清表方式一致。新表可自动覆盖。
2. **dropdb + createdb + migrate**：更彻底，但需要建库权限，且会丢掉 schema；本地开发不需要。
3. **只给手动 psql 命令**：容易过时，且没有生产保护。

选 1：与现有 `drizzle-kit migrate` 工作流吻合，风险最低。

## 实现要点

- 新增 `apps/api/src/core/database/reset.ts`：
  - 读取 `--yes`（或 `CONFIRM_DB_RESET=yes`）作为显式确认；`NODE_ENV=production` 还需 `ALLOW_DB_RESET=true`。
  - 从 Drizzle schema 推导 `public` 业务表名，加上 `nest_outbox.messages / inbox / dead_letters`；以 `TRUNCATE ... RESTART IDENTITY CASCADE` 一次清空。
  - 之后调用 `migrate(db, { migrationsFolder: resolve(..., 'drizzle') })` 应用待执行迁移。
  - 保留 `public.migrations` 与 `nest_outbox.migrations` 不动。
- 脚本：根 `pnpm db:reset` 调用 `pnpm --filter api db:reset`；API 脚本带 `--yes`（输入 `pnpm db:reset` 本身即确认）。
- 测试：单元测试覆盖确认参数与生产环境守卫、TRUNCATE 表清单；本地 dev 库实测一次。
- 文档：更新 `README.md`、`AGENTS.md` 的命令列表。
