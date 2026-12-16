# 用 QQ 官方机器人发送提醒

通过 `@rain-noyau/push-qq-bot`，你可以在产品页填写接收目标，给好友或群发送纯文本提醒。官方机器人和 [OneBot](../push-qq-onebot/index.md) 可以同时启用，各自保存目标和发送记录。

## 用本机模拟服务收消息 {#demo}

按[准备示例](../../examples/notes.md#准备示例)构建仓库后，从仓库根目录运行以下命令。示例只访问本机临时端口，无需 QQ 账号，也无需真实密钥。

```sh
pnpm --filter @noyau-example/desktop exec electron ../qq-bot/index.cjs
```

1. 在「QQ 官方机器人」中保留应用标识 `10001` 和凭据引用 `notice`，选择「私聊」，在 OpenID 中填写 `Alice`。点击「保存配置」，再点击「启用」。
2. 点击「测试连接」，页面显示「连接正常」。此时终端没有收件记录。点击「发送到已保存目标」，终端应出现「本机模拟收件 Alice 测试提醒」。页面显示「已接受」和消息编号。
3. 选择「群聊」，填写 `Team_A`，保存配置。把测试消息改为「群通知」再发送，终端只收到一条发往 `Team_A` 的消息。改填 `Alice`、选择「私聊」，直接点击「查询所填目标的历史」，即可核对之前的私聊记录。查询不会更改已保存的群聊目标。
4. 试着分别发送「拒绝」和「断线」。前者显示发送失败和 HTTP 403，终端没有收件记录。后者在终端有一条收件记录，页面显示「发送结果待确认」。请先核对实际收件情况。
5. 切换到「OneBot 群聊」，填写群号 `123456`，保存并启用。切回官方机器人，停用后退出桌面 App，等终端回到命令提示符。

从仓库根目录启动独立 Server，打开终端打印的地址。

```sh
node src/examples/qq-bot/index.cjs
```

两个运行端共用仓库内的 `dist/qq-bot`。官方机器人仍停用，原目标和发送记录都保留。切换到 OneBot 后可以继续测试连接和发消息。按 `Ctrl+C` 停止 Server。

## 接入自己的产品

在产品目录安装与运行端版本一致的扩展包。

```sh
pnpm add --save-exact @rain-noyau/push @rain-noyau/push-qq-bot @rain-noyau/credentials
```

在共享产品入口列出允许使用的应用标识和凭据引用。把示例标识 `10001` 换成产品的 AppID，在运行端的[凭据来源](../credentials/index.md)中为引用 `notice` 提供 AppSecret。以下示例从宿主已经提供的 `QQ_APP_SECRET` 读取密钥。密钥只在后台使用。

```js [product.cjs]
const { join } = require('node:path')
const { createCredentialsModule } = require('@rain-noyau/credentials')
const { createPushModule } = require('@rain-noyau/push')
const { createQQBotChannel } = require('@rain-noyau/push-qq-bot')

const credentials = createCredentialsModule({
  external: ref => ref === 'notice' ? process.env.QQ_APP_SECRET : undefined,
})
const bot = createQQBotChannel({
  applications: [{ appId: '10001', credentialRef: 'notice' }],
})
const push = createPushModule([bot], { managed: true, reliable: true, credentials })

module.exports = {
  page: join(__dirname, 'ui'),
  modules: [credentials, { ...push, management: [...push.management, 'list'] }],
  managementAccess: { push: {
    configure: 'local', channels: 'local', setEnabled: 'local',
    testConnection: 'local', testSend: 'local', list: 'local',
  } },
}
```

这份入口仅允许本机页面管理渠道、测试和查看历史。要同时使用 OneBot，把 [createOneBotChannel()](../push-qq-onebot/api.md) 的返回值也放入 `createPushModule()` 的渠道数组。

## 从产品页测试

在使用构建工具的产品页中，把下面的标识换成已授权的应用和该应用下的实际 OpenID。私聊填写用户 OpenID，群聊填写群 OpenID。QQ 号和群号用于 OneBot，不能用它们代替官方机器人的 OpenID。

```js
import {
  configurePushChannel, setPushChannelEnabled, testPushConnection,
  sendTestPush, listPushRecords,
} from '@rain-noyau/push/client'

const channel = 'qq-bot'
const target = { appId: '10001', group_openid: 'Team_A' }
await configurePushChannel({ channel, target, credentialRef: 'notice' })
await setPushChannelEnabled({ channel, enabled: true })
const result = await testPushConnection({ channel })
if (result.available) {
  await sendTestPush({ channel, message: '群通知' })
  console.log(await listPushRecords({ channel, target }))
} else {
  console.log(result.reason)
}
```

把目标改为 `{ appId: '10001', openid: 'Alice' }` 即可测试私聊。测试连接成功只代表取得了访问令牌，主动消息仍受平台权限和频率限制。请对照会话中的实际消息和记录里的 `result.receipt`。[接口调用与鉴权](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/interface-framework/api-use.html) · [主动消息规则](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/overview.html)

## 让业务提醒随保存一起生效

在[业务模块的保存操作](../push/index.md#reliable)中，用相同的渠道和已保存的目标登记提醒。下面的代码放在写入业务结果的同一个操作里，`use` 由该操作提供。

```js
const { registerPush } = require('@rain-noyau/push')
const record = registerPush(use, {
  channel: 'qq-bot',
  target: { appId: '10001', group_openid: 'Team_A' },
  dedupKey: 'release/2',
  message: '版本 2 已发布',
})
```

登记后用 `listPushRecords({ channel, target })` 查找同一 `record.id`。缺凭据时记录保持待发，重新授权后可继续发送。停用或更换目标时，尚未发出的旧提醒会跳过。发送结果待确认时，接管端不会自动重发。

[渠道参数和回执](./api.md) · [HTTP 端点](./http.md)
