# 用 QQ 官方机器人发送提醒

通过 `@rain-noyau/push-qq-bot`，你可以在产品页用绑定码选择会话或手填接收目标，给好友或群发送纯文本提醒。官方机器人和 [OneBot](../../extensions/push-qq-onebot/index.md) 可以同时启用，各自保存目标和发送记录。

## 用本机模拟服务收消息 {#demo}

按[准备示例](../notes.md#准备示例)构建仓库后，从仓库根目录运行以下命令。示例只访问本机临时端口，无需 QQ 账号，也无需真实密钥。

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

## 用绑定码选择会话 {#binding}

在上面的示例中，你可以留空 OpenID。示例用终端模拟 QQ 来信。输入命令时，把 `A1B2C3D4E5F6` 换成页面显示的绑定码。

1. 选择「QQ 官方机器人」和「私聊」，点击「获取绑定码」。在启动示例的终端里输入 `私聊 A1B2C3D4E5F6`，按回车。
2. 回到页面，点击「核对目标」，确认显示「私聊 Alice」。这时原配置仍然有效。点击「确认绑定」后，已保存的目标变为 `Alice`。如果渠道已停用，请先点击「启用」。
3. 点击「发送到已保存目标」，终端会打印「本机模拟收件 Alice 测试提醒」。点击「查询所填目标的历史」，核对消息编号。
4. 改选「群聊」，重新获取绑定码。先试着用新码发送私聊，再点击「核对目标」。页面提示「暂未收到匹配的绑定码」，已保存目标仍为 `Alice`。用 `群聊` 加空格和新码模拟群内 @ 机器人，核对「群聊 Team_A」并确认绑定。再次测试时，终端会打印「本机模拟收件 Team_A 测试提醒」。

绑定码五分钟内有效，重新获取会使旧码失效。只接受第一个匹配的会话。如果核对结果有误，请重新获取。确认换目标后，原目标的待发消息会标为已跳过，历史仍然可查。

## 接入自己的产品

在产品目录安装与运行端版本一致的扩展包。

```sh
pnpm add --save-exact @rain-noyau/push@0.7.1 @rain-noyau/push-qq-bot@0.7.1 @rain-noyau/credentials@0.7.1
```

在共享产品入口列出允许使用的应用标识和凭据引用。把示例标识 `10001` 换成产品的 AppID，在运行端的[凭据来源](../../extensions/credentials/index.md)中为引用 `notice` 提供 AppSecret。以下示例从宿主已经提供的 `QQ_APP_SECRET` 读取密钥。密钥只在后台使用。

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

这份入口仅允许本机页面管理渠道、测试和查看历史。要同时使用 OneBot，把 [createOneBotChannel()](../../extensions/push-qq-onebot/api.md) 的返回值也放入 `createPushModule()` 的渠道数组。

## 从已验证的 QQ 来信取得目标 {#events}

在 QQ 开放平台订阅单聊和群聊 @ 消息。请按[事件订阅与通知](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/interface-framework/event-emit.html)在产品后台验证 Webhook 请求签名，或从已完成鉴权的网关连接接收事件。仅把已验证的事件和对应的应用标识传给同一个 `bot` 实例。应用标识应取自验签所用的应用配置或连接身份。

```js
function onVerifiedMessage(appId, payload) {
  return bot.receiveVerifiedEvent(appId, payload)
}
```

[receiveVerifiedEvent()](../../extensions/push-qq-bot/api.md#receive-event) 只记录匹配的候选目标。产品页通过 `push.configure` 获取绑定码、核对目标和确认保存。以下代码可放在产品页面中运行。用户在 QQ 私聊中发送绑定码后点击「确定」即可核对目标。要绑定群聊，把 `kind` 改为 `'group'`，请用户在目标群 @ 机器人并发送绑定码。

```js
async function bind(binding) {
  const response = await fetch('/api/modules/push/configure', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ channel: 'qq-bot', binding }),
  })
  if (!response.ok) throw new Error(await response.text())
  return (await response.json()).data
}

const { code } = await bind({
  action: 'start', appId: '10001', credentialRef: 'notice', kind: 'private',
})
alert('请在五分钟内给机器人发送 ' + code)
const { target } = await bind({ action: 'check', code })
if (!target) {
  console.log('暂未收到匹配的绑定码')
} else if (confirm('确认绑定 ' + JSON.stringify(target) + '？')) {
  console.log(await bind({ action: 'confirm', code }))
}
```

确认成功后会打印包含 `target` 和 `enabled` 的配置。获取和确认绑定码都需要目标管理权限。启用渠道、测试发送和查看记录仍需分别授权。产品页没有接收 QQ 回调的端点，切勿把来信处理函数注册为公开操作。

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

在[业务模块的保存操作](./push.md#reliable)中，用相同的渠道和已保存的目标登记提醒。下面的代码放在写入业务结果的同一个操作里，`use` 由该操作提供。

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

[渠道参数和回执](../../extensions/push-qq-bot/api.md) · [HTTP 端点](../../extensions/push-qq-bot/http.md)
