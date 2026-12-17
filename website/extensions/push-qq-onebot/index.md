# QQ 提醒与 OneBot v11

通过已有的 OneBot v11 HTTP 服务向好友或群发送提醒。

[createOneBotChannel 参数与返回值](./api.md) · [HTTP 端点](../push/http.md)

## 安装 {#安装}

```sh
pnpm add --save-exact @rain-noyau/push@0.7.1 @rain-noyau/push-qq-onebot@0.7.1
```

## 注册渠道 {#接入自己的产品}

从 `@rain-noyau/push-qq-onebot` 导入 `createOneBotChannel`。

`createOneBotChannel(options)` 返回 `qq-onebot` 渠道，将它交给 [Push](../push/index.md)。

| 选项 | 用途 |
| --- | --- |
| `baseUrl` | HTTP 或 HTTPS 服务地址，可含反向代理路径前缀 |
| `token` | 固定的服务鉴权令牌 |
| `credentialRefs` | 启用[渠道管理](../push/index.md#managed)时允许使用的凭据引用，不能与 `token` 并用 |
| `timeoutMs` | 等待完整回执的毫秒数，默认 `10000` |

## 目标与回执 {#verify}

好友目标只传 `user_id`，群目标只传 `group_id`。收到有效的 `message_id` 且服务报告成功时，`receipt` 为消息编号。异步受理、缺少编号或发送后断线都可能返回 `unconfirmed`，请先核对接收端。

该渠道共用 [Push HTTP 端点](../push/http.md)。

[示例 · 用最小笔记核对好友和群提醒](../../examples/extensions/push-qq-onebot.md)
