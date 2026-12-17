# 资料迁移

产品改变资料格式时，在 [ProductEntry.migration](../api/session.md#migration) 声明目标版本和逐版升级步骤。**资料版本和程序版本分别管理。** 空目录直接初始化到目标版本，已有资料但没有版本记录的目录从 v1 开始。

## 迁移配置

| 字段 | 含义 |
| --- | --- |
| `version` | 目标资料版本，正安全整数。未声明迁移时使用 v1 |
| `steps[n]` | 同步函数 `(directory, use)`，把版本 n 升到 n + 1，只改动传入的副本 |
| `additionalBytes` | 完整副本以外还需要的峰值空间，单位为字节，默认 `0` |
| `validate(directory)` | 用目标格式读回安装后的实际资料，失败时抛出错误 |

框架在执行前检查迁移路径、文件能否隔离和剩余空间。副本涵盖整个资料目录，包括附件和未注册模块的数据。步骤和校验函数都应同步完成并返回 `undefined`。

## 给已有模型增加唯一键 {#unique-keys}

在迁移步骤中通过 [use](../api/session.md#migration-models) 读取旧记录，按业务规则合并、更新或移除重复值。已有约束在迁移期间仍生效。目标模型的[新约束](./unique-keys.md)在步骤和校验完成后启用，仍有冲突会触发恢复。

## 失败恢复和重试

- 迁移失败或中断后，接管端先恢复迁移前的版本。兼容该版本的程序可从 `session.migrationFailure` 读取提示。
- 要求较新版本的程序会收到 `MigrationRecoveryError`。`message` 包含原因，`restoredVersion` 是已恢复的资料版本。
- 修正问题并经用户明确选择重试后，给 [serve](../api/server.md#serve)、[runDesktop](../api/desktop.md#run-desktop) 或 [openProduct](../api/session.md#open-product) 传入 `retryMigration: true`。

与[程序升级](./upgrade.md)同时进行时，迁移保护点会保留到升级确认。

[示例 · 迁移旧笔记并验证失败恢复](../examples/migration.md)
