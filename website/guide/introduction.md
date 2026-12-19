# 使用指南

Noyau 用同一份页面和业务模块运行桌面 App 与独立 Server。页面负责交互，业务模块在 Node.js 中读写资料。只需要一种运行方式时，安装对应的包即可。

## 按用途查找 {#从哪里开始}

| 要做什么 | 配置与用法 | 相关 API |
| --- | --- | --- |
| 启动浏览器或桌面应用 | [安装与启动](./quick-start.md) | [serve](../api/server.md#serve) · [runDesktop](../api/desktop.md#run-desktop) |
| 注册页面、模块和操作 | [产品入口与业务模块](./product-entry.md) | [ProductEntry](../api/product-entry.md#product-entry) |
| 从 HTML、Vue 或 React 发请求 | [前端接入](./frontend.md) | [callOperation](../api/client.md#call-operation) · [HTTP](../api/http/modules.md) |
| 让手机访问同一份资料 | [局域网访问](./lan-access.md) | [system](../api/system-access.md) |
| 限制哪些人能执行某项操作 | [操作权限](./management.md) | [managementAccess](../api/product-entry.md#management-access) |
| 换端后沿用列表排序 | [自定义设置](../extensions/settings/index.md) | [createSettingsModule](../extensions/settings/api.md#create-settings-module) |
| 按模块和级别排查运行问题 | [本机日志](../extensions/logs/index.md) | [createLogsModule](../extensions/logs/api.md#create-logs-module) |
| 把一次检查的经过交给维护者核对 | [脱敏诊断包](../extensions/diagnostics/index.md) | [createDiagnosticsModule](../extensions/diagnostics/api.md#create-diagnostics-module) |
| 定义字段、新增、修改或删除记录 | [模型与读写](./save-data.md) | [集合方法](../api/models.md#use-model) |
| 查列表和总数 | [筛选、排序与分页](./filter-data.md) | [get](../api/models.md#get) · [count](../api/models.md#count) |
| 去重或批量写入 | [唯一键与批量写入](./unique-keys.md) | [upsert](../api/models.md#upsert) · [batch](../api/models.md#batch) |
| 交付安装包或压缩包 | [桌面](./desktop-package.md) · [Server](./server-package.md) | [packDesktop](../api/desktop.md#pack-desktop) · [packServer](../api/server.md#pack-server) |
| 兼容旧资料、切换版本 | [资料迁移](./migration.md) · [升级与回档](./upgrade.md) | [migration](../api/session.md#migration) · [launchProduct](../api/launcher.md#launch-product) |

需要定时任务、备份、推送等功能时，按功能选择[扩展包](../extensions/index.md)。完整项目和可运行代码都在[示例](../examples/index.md)。

## 两端共用哪些配置？ {#两端如何共用一个产品}

[产品入口](./product-entry.md)的 `page` 和 `modules` 决定显示哪个页面、能调用哪些操作。桌面 App 可额外配置[窗口与托盘](./desktop-package.md#window)。独立 Server 可配置[局域网验证页](./lan-access.md#提供产品验证界面)。

## 资料保存在哪里？ {#切换宿主后-资料在哪里}

`directory` 指向运行端打开的资料目录。要换端继续使用原数据，请退出当前实例，再由另一端打开同一目录。前端构建目录、程序安装目录和资料目录应分开存放。

**同一时刻只有一个运行实例能打开这份资料。** 多台设备同时使用时，让它们访问同一个独立 Server。
