# 按功能选择扩展包

点击包名查看安装步骤和示例。已经接入扩展包时，可以直接查方法或 HTTP 请求格式。

| 想实现的功能 | 安装与接入 | 接口参考 |
| --- | --- | --- |
| 保存离线原图，换端后继续查看 | [Attachments](./attachments/index.md) | [方法](./attachments/api.md) · [HTTP](./attachments/http.md) |
| 按类别查看占用、设置容量和清理缩略图 | [Cache](./cache/index.md) | [方法](./cache/api.md) · [HTTP](./cache/http.md) |
| 把资料导出到文件，再导入另一个目录 | [Transfer](./transfer/index.md) | [方法](./transfer/api.md) · [HTTP](./transfer/http.md) |
| 定时执行任务，换端后查看结果 | [Tasks](./tasks/index.md) | [方法](./tasks/api.md) · [HTTP](./tasks/http.md) |
| 保存主题选择，让多个页面跟着切换 | [Theme](./theme/index.md) | [方法](./theme/api.md) · [HTTP](./theme/http.md) |
| 在本机加密保存凭据，换端后检查可用性 | [Credentials](./credentials/index.md) | [方法](./credentials/api.md) · [HTTP](./credentials/http.md) |
| 检查新版、下载并查看进度 | [Updates](./updates/index.md) | [方法](./updates/api.md) · [HTTP](./updates/http.md) |
| 自定义推送渠道，查询发送记录 | [Push](./push/index.md) | [方法](./push/api.md) · [HTTP](./push/http.md) |
| 在关窗驻留时用通知唤回原窗口 | [桌面通知](./push-desktop/index.md) | [渠道配置](./push-desktop/api.md) · [HTTP](./push-desktop/http.md) |
| 用 QQ 官方机器人发送私聊或群聊提醒 | [QQ 官方机器人](./push-qq-bot/index.md) | [渠道配置](./push-qq-bot/api.md) · [HTTP](./push-qq-bot/http.md) |
| 通过 OneBot v11 提醒 QQ 好友或群 | [OneBot](./push-qq-onebot/index.md) | [渠道配置](./push-qq-onebot/api.md) · [推送 HTTP](./push/http.md) |

发送 QQ 提醒时，**Push** 负责受理消息和记录结果。已有 OneBot v11 HTTP 服务时可接入 **OneBot**，持有官方机器人应用凭据时可接入 **QQ 官方机器人**。两个渠道可以分别启停。

## 如何接入已有产品？

1. 在产品目录安装需要的包。`@rain-noyau/*` 各包的版本应与运行端一致。
2. 在[产品入口](../guide/product-entry.md#注册到产品入口)的 `modules` 中保留原有模块，加入扩展包创建的模块。
3. 重启运行端，按指南调用操作，核对页面或文件中的结果。

各篇示例都可以单独阅读。想逐个试用时，从[快速上手](../guide/quick-start.md)的项目副本开始，避免覆盖自己的产品入口和页面。

## 哪些功能已经内置？

[保存与读取资料](../guide/save-data.md)使用框架的模型和集合。[配置局域网访问](../guide/lan-access.md)使用独立 Server 提供的 `system` 模块。这两项都无需注册扩展包。
