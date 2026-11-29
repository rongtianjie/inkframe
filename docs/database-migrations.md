# 数据库结构版本管理与迁移说明

本项目使用有序增量迁移机制维护 PostgreSQL 数据库结构与历史数据兼容性。

## 1. 版本追踪机制

- **`schema_migrations`**：记录已执行的每一份迁移脚本（`version`、`name`、`checksum`、`app_version`、`applied_at`、`duration_ms`）。
- **`schema_meta`**：单行元数据表，记录当前数据库已就绪的 `schema_version` 与最近一次启动的服务程序 `app_version`。
- 迁移脚本存放于 `src/db/migrations/`，按 `0001_<name>.sql`、`0002_<name>.sql`（或 `.js`）顺序严格连续编号。

## 2. 支持的升级路径与启动检查

服务启动时（`src/server.js` 调用 `migrate()`）会自动申请 PostgreSQL Advisory Lock 并按以下规则执行：

1. **全新空数据库**：从 `v1` 依次执行至当前最新 `APP_SCHEMA_VERSION`。
2. **无版本记录的存量旧库（v1.0.0 及更早版本）**：`0001_initial.sql` 采用幂等建表与 `ADD COLUMN IF NOT EXISTS` / 数据回填逻辑，可将任意早期旧库平滑补齐至基线 `v1` 并写入版本记录，再继续向上迁移至最新版本（支持跨单版本与跨多版本）。
3. **低于当前程序的版本化数据库（`dbVersion < APP_SCHEMA_VERSION`）**：按版本号顺序逐个事务执行待应用迁移脚本；单步失败自动回滚，已执行历史数据完整保留。
4. **高于当前程序的数据库（`dbVersion > APP_SCHEMA_VERSION`）**：为防止低版本服务意外破坏高版本数据结构，启动阶段将直接报错退出（`ERR_DB_VERSION_TOO_NEW`）。

## 3. 旧版备份恢复时的迁移处理

通过后台「备份与恢复」导入 `.zip` 备份包时，即使备份来自旧版本（如 `schemaVersion = 1`）：

1. 系统先在事务中按备份清单中的 `schemaVersion` 重建对应历史版本的表结构；
2. 导入备份数据并重置所有自增序列；
3. 若备份版本低于当前服务程序版本，立即在同一个事务内顺序执行 `v{backup} -> v{current}` 全部增量迁移脚本；
4. 事务提交后再原子替换 `uploads/` 附件目录，同时保留目标实例当前的 S3/WebDAV 远程存储配置。

## 4. 新增 Schema 变更的开发规范

- 在 `src/db/migrations/` 新增连续编号的迁移文件（例如 `0003_add_xxx.sql` 或 `.js`），不要修改已发布版本的旧迁移文件。
- 同步更新 `src/db/schema.sql` 作为当前完整结构参考快照。
- 每次新增迁移需补充集成测试，验证从上一版本及基线 `v1` 迁移、以及重复启动的幂等安全性。
