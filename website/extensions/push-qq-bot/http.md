# QQ 官方机器人 HTTP 端点

产品页通过 [Push HTTP 端点](../push/http.md) 操作官方机器人。请求方法为 `POST`，请求头使用 `Content-Type: application/json`。下表的路径均以 `/api/modules/push/` 开头。

| 操作 | JSON 正文 | 成功响应中的 `data` |
| --- | --- | --- |
| `configure` | `{"channel":"qq-bot","target":{"appId":"10001","openid":"Alice"},"credentialRef":"notice"}` | 保存后的配置，首次保存时 `enabled` 为 `false` |
| `setEnabled` | `{"channel":"qq-bot","enabled":true}` | 含新启用状态的配置 |
| `channels` | `null` | 各渠道的目标、启用状态和可用性，配置过凭据的渠道还包含引用 |
| `testConnection` | `{"channel":"qq-bot"}` | 连接结果，`available` 为 `false` 时包含原因 |
| `testSend` | `{"channel":"qq-bot","message":"私聊测试"}` | 一条含目标和[发送结果](./api.md#连接和发送结果)的记录 |
| `list` | `{"channel":"qq-bot","target":{"appId":"10001","openid":"Alice"}}` | 匹配原目标的记录数组 |

配置群聊时，把 `configure` 正文改成下面的内容。后续查询该群的消息时，把同样的 `target` 传给 `list`。

```json
{
  "channel": "qq-bot",
  "target": { "appId": "10001", "group_openid": "Team_A" },
  "credentialRef": "notice"
}
```

[示例入口](./index.md)只允许本机调用上表操作，未授权返回 HTTP 403。应用和凭据引用不匹配、同时指定两种目标或在测试发送请求中替换目标，返回 HTTP 400。不要在请求中附加 AppSecret、访问令牌或服务地址。

HTTP 200 表示产品操作返回了结果。发送后仍需查看 `data.result.status`。要停用官方机器人，把 `setEnabled` 中的 `enabled` 改为 `false`，OneBot 的状态不会改变。
