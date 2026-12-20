# 扩展包

按功能查安装命令和配置，或直接查看方法签名与 HTTP 请求。包名统一使用 `@rain-noyau/` 前缀，版本与运行端保持一致。

## 后台与应用

| 功能与安装 | 包名 | 接口 |
| --- | --- | --- |
| [后台任务与执行计划](./tasks/index.md) | `tasks` | [API](./tasks/api.md) · [HTTP](./tasks/http.md) |
| [检查与下载更新](./updates/index.md) | `updates` | [API](./updates/api.md) · [HTTP](./updates/http.md) |
| [主题切换与同步](./theme/index.md) | `theme` | [API](./theme/api.md) · [HTTP](./theme/http.md) |
| [自定义设置](./settings/index.md) | `core` 的 `/settings` 入口 | [API](./settings/api.md) · [HTTP](./settings/http.md) |
| [本机日志](./logs/index.md) | `core` 的 `/logs` 入口 | [API](./logs/api.md) · [HTTP](./logs/http.md) |
| [脱敏诊断包](./diagnostics/index.md) | `core` 的 `/diagnostics` 入口 | [API](./diagnostics/api.md) · [HTTP](./diagnostics/http.md) |

## 资料和文件

| 功能与安装 | 包名 | 接口 |
| --- | --- | --- |
| [备份导出与导入](./transfer/index.md) | `transfer` | [API](./transfer/api.md) · [HTTP](./transfer/http.md) |
| [附件与离线原件](./attachments/index.md) | `attachments` | [API](./attachments/api.md) · [HTTP](./attachments/http.md) |
| [缓存容量与清理](./cache/index.md) | `cache` | [API](./cache/api.md) · [HTTP](./cache/http.md) |
| [凭据存储与迁移](./credentials/index.md) | `credentials` | [API](./credentials/api.md) · [HTTP](./credentials/http.md) |

## 通知与推送 {#push}

| 功能与安装 | 包名 | 接口 |
| --- | --- | --- |
| [即时发送与可靠推送](./push/index.md) | `push` | [API](./push/api.md) · [HTTP](./push/http.md) |
| [桌面通知](./push-desktop/index.md) | `push-desktop` | [API](./push-desktop/api.md) · [HTTP](./push-desktop/http.md) |
| [QQ 官方机器人](./push-qq-bot/index.md) | `push-qq-bot` | [API](./push-qq-bot/api.md) · [HTTP](./push-qq-bot/http.md) |
| [QQ 提醒与 OneBot v11](./push-qq-onebot/index.md) | `push-qq-onebot` | [API](./push-qq-onebot/api.md) · [HTTP](./push/http.md) |

## 注册方式

普通扩展的工厂函数返回业务模块，放入[产品入口的 modules](../guide/product-entry.md#定义业务模块)。推送渠道由 [Push](./push/index.md) 统一注册。模块声明的管理操作默认仅供后台调用，页面需要[逐项授权](../guide/management.md)。

[模型读写](../guide/save-data.md)和[局域网访问](../guide/lan-access.md)由框架内置。[扩展包示例](../examples/index.md#extensions)集中提供可以运行的项目和配置。
