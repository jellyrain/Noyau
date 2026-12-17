# 升级与回档

程序升级需要保留原启动入口和配套的资料目录。新版必须读回原资料并确认结果，框架记录成功后才允许写入和执行后台任务。

## 选择升级入口

| 交付方式 | 配置 | 何时切换 |
| --- | --- | --- |
| [桌面 App](./desktop-package.md#upgrade) | `packDesktop` 的 `upgrade` 和[桌面产品工厂](../api/desktop.md#desktop-update) | 用户选择立即安装或退出时安装 |
| [独立 Server](./server-package.md#upgrade) | `packServer` 的 `upgrade.directory` 和产品工厂 | 停服后运行 `update`，再执行原 `serve` 命令 |
| 自行提供固定入口 | [bindProductDirectory](../api/launcher.md#bind-product-directory) 和 [launchProduct](../api/launcher.md#launch-product) | 每次从固定入口启动时检查切换或恢复状态 |

## 首次启动确认

[UpgradeDeclaration](../api/launcher.md#upgrade-declaration) 声明当前程序版本 `version`、首次启动时限 `timeoutMs`、读取操作 `read` 和校验函数 `confirm(actual, previous)`。

`read` 必须是已列入 `observable` 的读取操作。`actual` 是新版读回的值，`previous` 是旧版读取结果。资料结构变化时，按[迁移规则](./migration.md)比较两者。只有返回 `true` 才确认就绪。

等待确认时，业务写入返回 HTTP 503，后台任务暂停。读取失败、确认失败或超时会触发回档。

## 中断后如何恢复

每次启动都调用 `launchProduct` 的固定入口会根据成功记录决定恢复方式。

| 中断时机 | 从原入口重开 |
| --- | --- |
| 成功记录写入前 | 恢复旧程序和配套资料。再次升级需要重新发起 |
| 成功记录写入后 | 使用新版并保留新写入，继续清理回退副本和缓存 |

`packDesktop` 生成的图形入口在用户发起更新时运行升级程序，支持首次启动失败自动回退。普通重开直接启动 `current` 下的程序，无法在该目录缺失时自行恢复。

[示例 · 用固定入口验证升级和回档](../examples/upgrade.md)
