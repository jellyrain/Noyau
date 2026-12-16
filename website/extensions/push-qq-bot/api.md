# QQ 官方机器人渠道 API

## createQQBotChannel()

从 `@rain-noyau/push-qq-bot` 导入。

```ts
import type { PushChannel } from '@rain-noyau/push'

interface QQBotOptions {
  applications: readonly { appId: string; credentialRef: string }[]
  baseUrl?: string
  timeoutMs?: number
}

function createQQBotChannel(options: QQBotOptions): PushChannel
```

返回标识为 `qq-bot` 的推送渠道。将它交给 [createPushModule()](../push/api.md)，启用 `managed` 并指定 `credentials`。登记待发消息还需启用 `reliable`。

| 参数 | 说明 |
| --- | --- |
| `applications` | 产品允许的应用和凭据引用列表，至少一项。`appId` 为数字字符串，`credentialRef` 指向 AppSecret。一个引用只能出现一次。 |
| `baseUrl` | 默认 `https://api.bot.qq.com`。只能由产品入口指定，仅含协议、主机和可选端口。请使用可信的 HTTPS 服务。本机模拟支持 `http://127.0.0.1`、`http://[::1]` 和 `http://localhost`。不跟随重定向。 |
| `timeoutMs` | 默认 10000 毫秒。每次发送中的鉴权和等待消息回执共用这段时间。允许 1 至 2147483647 的整数，超出范围抛出 `RangeError`。 |

无效地址、应用标识或重复引用会抛出错误。推送模块在注册时还会检查引用列表。应用和凭据引用是一组授权，保存配置和接管后取用凭据时都会核对。

## 目标

把下面的目标传给 [configurePushChannel()](../push/api.md#managed)，并在同一层指定 `channel: 'qq-bot'` 和 `credentialRef`。每次配置一个目标，OpenID 只允许英文字母、数字、下划线和连字符。

| `target` | QQ 接口 |
| --- | --- |
| `{ appId: '10001', openid: 'Alice' }` | [发送单聊消息](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_users_user_openid_messages.post.html) |
| `{ appId: '10001', group_openid: 'Team_A' }` | [发送群聊消息](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_messages.post.html) |

应用标识也是目标的一部分。更换应用、会话类型或 OpenID，都会跳过原目标尚未发送的提醒。按目标查历史时也要提供应用标识。

## 连接和发送结果

`testPushConnection({ channel: 'qq-bot' })` 使用当前端解析的凭据换取访问令牌，成功时返回 `{ available: true }`，失败时返回 `{ available: false, reason }`。检查连接不会向会话发送消息。

每次实际发送都先鉴权，再以 `msg_type: 0` 发送文本。`sendTestPush()` 和 `listPushRecords()` 返回的记录通过 `result.status` 表示结果。

| 状态 | 含义 |
| --- | --- |
| `accepted` | 收到 HTTP 200 和有效消息编号，`receipt` 为编号。 |
| `failed` | 未取得访问令牌，或 QQ 明确拒绝发送。查看 `reason` 核对 HTTP 状态或错误码。 |
| `unconfirmed` | 发送后断线、超时、回执无效或缺少有效编号。渠道不保证按提醒编号去重，不自动重发。 |
| `unavailable` | 即时或测试发送时渠道已停用、缺少凭据或当前端不允许该配置。 |
| `pending` | 可靠推送等待发送、等待授权恢复或等待重试。 |
| `skipped` | 可靠推送已因停用、目标变化等原因跳过。 |

鉴权请求遇到网络错误、HTTP 429 或 5xx 时还没提交消息，可靠推送会按[有限重试规则](../push/api.md#retry)处理。即时和测试发送只尝试一次。记录不保存服务返回的错误原文、AppSecret 或访问令牌。
