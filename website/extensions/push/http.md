# Push HTTP 端点

注册 `push` 模块后，桌面页面与独立 Server 的产品页可使用以下请求。请求头使用 `Content-Type: application/json`，局域网访客须具备当前访问权限。

| 请求 | JSON 正文 | 成功响应中的 `data` |
| --- | --- | --- |
| `POST /api/modules/push/send` | `{"channel":"inbox","target":"值班组","message":"笔记导出完成"}` | 本次发送的 `PushRecord` |
| `POST /api/modules/push/list` | `null` 或 `{"channel":"inbox","target":"值班组"}`，两个筛选条件可分别省略 | 符合条件的 `PushRecord[]`，空目录返回 `[]` |
| `POST /api/modules/push/clearHistory` | `null` | [已清理的记录数](./api.md#clear-history)。默认不向页面开放，未获授权返回 HTTP 403。 |

设置 `managed: true` 后还可使用下列端点。这些端点及 `send` 需要分别在 `managementAccess.push` 中授权，未授权时返回 HTTP 403。`send` 必须指定已保存的目标。首次配置默认停用，不能在测试请求中修改目标、服务地址或鉴权信息。[参数和返回值](./api.md#managed)

| 请求 | JSON 正文 | 成功响应中的 `data` |
| --- | --- | --- |
| `POST /api/modules/push/channels` | `null` | `ChannelStatus[]` |
| `POST /api/modules/push/configure` | `{"channel":"inbox","target":"值班组"}` | `ChannelSettings` |
| `POST /api/modules/push/setEnabled` | `{"channel":"inbox","enabled":true}` | `ChannelSettings` |
| `POST /api/modules/push/testConnection` | `{"channel":"inbox"}` | `ChannelAvailability` |
| `POST /api/modules/push/testSend` | `{"channel":"inbox","message":"测试提醒"}` | 本次测试的 `PushRecord` |

提供 `bindTarget()` 的渠道还可向 `configure` 提交 `{ channel, binding }`，例如[用绑定码选择 QQ 会话](../push-qq-bot/http.md#binding)。此时不能另传 `target` 或 `credentialRef`。确认前返回渠道提供的预览，确认后返回 `ChannelSettings`，沿用配置目标的授权。

如果 OneBot 在产品入口声明了 `credentialRefs: ['bot']`，配置群聊时将以下内容作为 `POST /api/modules/push/configure` 的请求正文。

```json
{"channel":"qq-onebot","target":{"group_id":100},"credentialRef":"bot"}
```

配置响应和 `channels` 中的 `credentialRef` 仅表示引用。配置缺少必要引用、指定了渠道未声明的引用，或在受管理的发送和测试请求中另传引用，返回 HTTP 400。当前端缺少凭据时，连接测试返回 `available: false` 和原因，即时发送与测试发送记录为 `unavailable`，原目标的待发消息保留为 `pending`。[重新授权后续发](./index.md#credentials)

[可靠推送登记](./api.md#register-push)在业务保存操作的事务中执行，没有独立的登记端点。页面调用产品自定义的业务保存端点。遇到推送去重键冲突时，业务保存返回 HTTP 400，本次变更全部撤销。通过 `list` 核对可靠推送的 `dedupKey`、目标、尝试次数 `attempts` 和结果。首次登记时 `attempts` 为 `0`。状态 `pending` 表示等待发送或重试，`unconfirmed` 表示发送结果待确认，`skipped` 表示已跳过。查看 `result.reason` 了解原因。查询不会触发投递。[可靠推送的重试条件](./api.md#retry)

例如，发送被渠道接受后，响应含有框架的版本和已保存的记录。

```json
{
  "version": "0.7.1",
  "data": {
    "id": "push:delivery/44d89cb3-e57f-43a7-87a6-0d1b1cc18a32",
    "channel": "inbox",
    "target": "值班组",
    "result": { "status": "accepted", "receipt": "42" }
  }
}
```

收到 HTTP 200 后，检查 `result.status` 区分 `accepted`、`unavailable`、`failed` 和 `unconfirmed`。目标或消息类型错误、渠道未注册时返回 HTTP 400。客户端缺少回执时，可在原端或接管端调用 `list` 核对结果。[渠道回执语义](./api.md#pushchannel)
