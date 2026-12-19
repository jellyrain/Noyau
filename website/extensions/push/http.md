# Push HTTP 端点

注册 `push` 模块后，桌面页面与独立 Server 的产品页可使用以下请求。请求头使用 `Content-Type: application/json`，局域网访客须具备当前访问权限。

| 请求 | 正文类型 | 成功响应中的 `data` |
| --- | --- | --- |
| `POST /api/modules/push/send` | `{ channel: string, target: Target, message: string }` | 本次发送的 `PushRecord` |
| `POST /api/modules/push/list` | `null` 或 `{ channel?: string, target?: Target }`，两个筛选条件可分别省略 | 符合条件的 `PushRecord[]`，空目录返回 `[]` |
| `POST /api/modules/push/detail` | `{ id: string }`，传入可靠推送的消息编号 | [PushDetail](./api.md#detail)，包括原记录和按顺序排列的逐次投递结果 |
| `POST /api/modules/push/retry` | `{ id: string, attempts: number }`，传入失败项的消息编号和累计尝试次数 | [PushRetryResult](./api.md#manual-retry)，包括本次是否重试、更新后的记录或未发起的原因 |
| `POST /api/modules/push/messagesForTask` | `{ runId: string }`，传入任务标识 | [关联的可靠推送编号](./api.md#source) `string[]` |
| `POST /api/modules/push/sourceTask` | `{ id: string }`，传入可靠推送的消息编号 | [首次登记任务的标识](./api.md#source) `string`，缺少来源时为 `null` |
| `POST /api/modules/push/clearHistory` | `null` | [已清理的记录数](./api.md#clear-history)。默认不向页面开放，未获授权返回 HTTP 403。 |

`detail`、`messagesForTask` 和 `sourceTask` 仅在启用 `reliable: true` 时注册。产品需在 `managementAccess.push` 中逐项设置权限，未授权页面返回 HTTP 403。缺少标识、消息编号无效、属于即时发送或已清理时返回 HTTP 400。查询不会再次发送。

`retry` 也需要 `reliable: true`，并单独检查 `managementAccess.push.retry`。未授权返回 HTTP 403。传入即时发送编号、无效次数或多余字段时返回 HTTP 400。HTTP 200 时先检查 `data.retried`，为 `true` 时从 `data.record.result` 读取渠道结果。已清理、已恢复、状态变化或缺少凭据等情况会返回 `false` 和 `data.reason`，不会排队补发。

设置 `managed: true` 后还可使用下列端点。这些端点及 `send` 需要分别在 `managementAccess.push` 中授权，未授权时返回 HTTP 403。`send` 必须指定已保存的目标。首次配置默认停用，不能在测试请求中修改目标、服务地址或鉴权信息。[参数和返回值](./api.md#managed)

| 请求 | 正文类型 | 成功响应中的 `data` |
| --- | --- | --- |
| `POST /api/modules/push/channels` | `null` | `ChannelStatus[]` |
| `POST /api/modules/push/configure` | `{ channel: string, target: Target, credentialRef?: string }` | `ChannelSettings` |
| `POST /api/modules/push/setEnabled` | `{ channel: string, enabled: boolean }` | `ChannelSettings` |
| `POST /api/modules/push/testConnection` | `{ channel: string }` | `ChannelAvailability` |
| `POST /api/modules/push/testSend` | `{ channel: string, message: string }` | 本次测试的 `PushRecord` |

提供 `bindTarget()` 的渠道还可向 `configure` 提交 `{ channel, binding }`，例如[用绑定码选择 QQ 会话](../push-qq-bot/http.md#binding)。此时不能另传 `target` 或 `credentialRef`。确认前返回渠道提供的预览，确认后返回 `ChannelSettings`，沿用配置目标的授权。

`Target` 为字符串或 JSON 对象，按[各渠道要求](./api.md#pushchannel)。OneBot 声明了 `credentialRefs` 时，`configure` 需要传入已声明的凭据引用。

配置响应和 `channels` 中的 `credentialRef` 仅表示引用。配置缺少必要引用、指定了渠道未声明的引用，或在受管理的发送和测试请求中另传引用，返回 HTTP 400。当前端缺少凭据时，连接测试返回 `available: false` 和原因，即时发送与测试发送记录为 `unavailable`，原目标的待发消息保留为 `pending`。[重新授权后续发](./index.md#credentials)

[可靠推送登记](./api.md#register-push)在业务保存操作的事务中执行，没有独立的登记端点。页面调用产品自定义的业务保存端点。遇到推送去重键冲突时，业务保存返回 HTTP 400，本次变更全部撤销。通过 `list` 核对可靠推送的 `dedupKey`、目标、尝试次数 `attempts` 和结果。首次登记时 `attempts` 为 `0`。状态 `pending` 表示等待发送或重试，`unconfirmed` 表示发送结果待确认，`skipped` 表示已跳过。查看 `result.reason` 了解原因。查询不会触发投递。[可靠推送的重试条件](./api.md#retry)

收到 HTTP 200 后，检查 `result.status` 区分 `accepted`、`unavailable`、`failed` 和 `unconfirmed`。目标或消息类型错误、渠道未注册时返回 HTTP 400。客户端缺少回执时，可在原端或接管端调用 `list` 核对结果。[渠道回执语义](./api.md#pushchannel)

## GET /api/modules/push/list {#observe}

订阅与 `POST /api/modules/push/list` 同权，返回相同的 `data`。默认订阅全部可见记录。可将上方的筛选条件编码为 `input` 查询参数，例如 `new URLSearchParams({ input: JSON.stringify({ channel: 'inbox' }) })`。请勿将敏感信息放入 URL。

成功响应额外包含 `revision`，用于[等待下一次变化](../../api/http/modules.md#observe)。重连后直接查询当前列表。想核对断线期间每次尝试的回执或原因，请另行授权并调用 `POST /api/modules/push/detail`。
