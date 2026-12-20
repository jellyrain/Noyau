# QQ 官方机器人

通过 QQ 官方机器人发送单聊或群聊消息。使用应用标识和会话 OpenID 确定收件人。

[createQQBotChannel 参数与返回值](./api.md) · [HTTP 端点](./http.md)

## 安装 {#安装}

```sh
pnpm add --save-exact @rain-noyau/push@0.8.0 @rain-noyau/push-qq-bot@0.8.0 @rain-noyau/credentials@0.8.0
```

## 注册渠道 {#接入自己的产品}

从 `@rain-noyau/push-qq-bot` 导入 `createQQBotChannel`。

`createQQBotChannel(options)` 返回 `qq-bot` 渠道。`applications` 列出应用 `appId` 和对应的 `credentialRef`。将渠道交给 [Push](../push/index.md#managed)，启用 `managed` 并传入[凭据模块](../credentials/index.md)。需要登记待发消息时还要启用 `reliable`。

## 目标绑定 {#binding}

每次配置一个目标。单聊使用 `appId` 和 `openid`，群聊使用 `appId` 和 `group_openid`。更换应用、会话类型或 OpenID 会跳过给原目标的待发消息。

## 接收事件 {#events}

由产品完成事件来源验证后，将应用标识和事件交给 [receiveVerifiedEvent](./api.md#receive-event)。通过 [configure](./api.md#binding) 使用绑定码设置目标。连接和投递都要核对应用与凭据引用的对应关系。

[示例 · 用模拟服务和绑定码发送消息](../../examples/extensions/push-qq-bot.md)
