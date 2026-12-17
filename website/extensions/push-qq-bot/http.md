# QQ 官方机器人 HTTP 端点

产品页通过 [Push HTTP 端点](../push/http.md) 操作官方机器人。请求方法为 `POST`，请求头使用 `Content-Type: application/json`。下表的路径均以 `/api/modules/push/` 开头。

| 操作 | 正文类型 | 成功响应中的 `data` |
| --- | --- | --- |
| `configure` | `{ channel: "qq-bot", target: Target, credentialRef: string }` | 保存后的配置，首次保存时 `enabled` 为 `false` |
| `setEnabled` | `{ channel: "qq-bot", enabled: boolean }` | 含新启用状态的配置 |
| `channels` | `null` | 各渠道的目标、启用状态和可用性，配置过凭据的渠道还包含引用 |
| `testConnection` | `{ channel: "qq-bot" }` | 连接结果，`available` 为 `false` 时包含原因 |
| `testSend` | `{ channel: "qq-bot", message: string }` | 一条含目标和[发送结果](./api.md#连接和发送结果)的记录 |
| `list` | `{ channel: "qq-bot", target: Target }` | 匹配原目标的记录数组 |

`Target` 为 `{ appId: string, openid: string }` 或 `{ appId: string, group_openid: string }`。查询某个会话的消息时，传入相同的 `target`。

操作受[产品授权](../../guide/management.md)限制，未授权返回 HTTP 403。应用和凭据引用不匹配、同时指定两种目标或在测试发送请求中替换目标，返回 HTTP 400。不要在请求中附加 AppSecret、访问令牌或服务地址。

HTTP 200 表示产品操作返回了结果。发送后仍需查看 `data.result.status`。要停用官方机器人，把 `setEnabled` 中的 `enabled` 改为 `false`，OneBot 的状态不会改变。

## 绑定码请求 {#binding}

绑定操作都向 `POST /api/modules/push/configure` 提交 JSON，共用 `managementAccess.push.configure` 的授权。后续请求的 `code` 使用第一次请求返回的 `data.code`。

| 步骤 | 正文类型 | 成功响应中的 `data` |
| --- | --- | --- |
| 获取绑定码 | `{ channel: "qq-bot", binding: { action: "start", appId: string, credentialRef: string, kind: "private" } }` | `code` 和 `expiresAt` |
| 核对目标 | `{ channel: "qq-bot", binding: { action: "check", code: string } }` | 等待来信时为 `{}`，匹配后为 `{ target: Target }` |
| 确认保存 | `{ channel: "qq-bot", binding: { action: "confirm", code: string } }` | 保存后的渠道配置 |

要绑定群聊，使用 `kind: "group"`。只有[后台收到匹配的事件](./api.md#receive-event)后才能确认。绑定码无效、过期、已用、尚未匹配就确认或夹带目标字段时，返回 HTTP 400。未获授权返回 HTTP 403。测试发送仍需 `managementAccess.push.testSend` 权限。
