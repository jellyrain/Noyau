# 发送与核对 QQ 提醒

`@rain-noyau/push-qq-onebot` 将产品的纯文本消息投递到已有的 OneBot v11 HTTP 服务。桌面 App 和独立 Server 可以在同一份产品入口中注册这个可选渠道。

## 在产品入口接入

在产品包所在目录安装与宿主版本一致的推送规范包和实现包。

```sh
pnpm add --save-exact @rain-noyau/push@0.6.0 @rain-noyau/push-qq-onebot@0.6.0
```

下面的产品入口从宿主环境读取服务地址和可选的 token。将创建的模块加入产品现有的 `modules`。凭据只传给宿主中的渠道实现。

```js [product.cjs]
const { join } = require('node:path')
const { createPushModule } = require('@rain-noyau/push')
const { createOneBotChannel } = require('@rain-noyau/push-qq-onebot')

const qq = createOneBotChannel({
  baseUrl: process.env.ONEBOT_URL,
  token: process.env.ONEBOT_TOKEN,
})
module.exports = { page: join(__dirname, 'ui'), modules: [createPushModule([qq])] }
```

在使用构建工具的产品页中，取得导出成功回执后调用 `sendPush()`。把下面的目标编号替换成自己要提醒的好友与群。

```js
import { sendPush } from '@rain-noyau/push/client'

for (const target of [{ user_id: '123456789' }, { group_id: '987654321' }]) {
  const record = await sendPush({ channel: 'qq-onebot', target, message: '本次笔记导出完成' })
  console.log(record.target, record.result)
}
```

要让用户在页面上保存或修改群号、停用 OneBot、单独检查连接和发送测试消息，参阅[分别管理收件箱与 OneBot](../push/index.md#managed)。其中的产品入口只向本机页面授权，连接和测试消息共用后台指定的服务地址。

## 改用凭据引用

按[凭据指南](../credentials/index.md)准备 `credentials`，通过本机凭据库或外部来源提供引用 `bot` 对应的 OneBot token。把入口中的 `qq` 和产品声明换成以下内容。

```js [product.cjs]
const qq = createOneBotChannel({
  baseUrl: process.env.ONEBOT_URL,
  credentialRefs: ['bot'],
})
module.exports = {
  page: join(__dirname, 'ui'),
  modules: [credentials, createPushModule([qq], { managed: true, reliable: true, credentials })],
  managementAccess: { push: {
    configure: 'local', setEnabled: 'local', testConnection: 'local', testSend: 'local',
  } },
}
```

在本机产品页保存测试群，启用后确认连接正常再发送测试消息。请将示例编号换成自己的测试群号。

```js
import {
  configurePushChannel, setPushChannelEnabled, testPushConnection, sendTestPush,
} from '@rain-noyau/push/client'

const channel = 'qq-onebot'
await configurePushChannel({ channel, target: { group_id: '987654321' }, credentialRef: 'bot' })
await setPushChannelEnabled({ channel, enabled: true })
const check = await testPushConnection({ channel })
if (check.available) console.log(await sendTestPush({ channel, message: '测试提醒' }))
else console.log(check.reason)
```

连接正常时，核对群里的「测试提醒」及返回的消息编号。凭据缺失时，页面提示重新授权。使用 [registerPush()](../push/api.md#register-push) 登记的待发消息会保留到授权恢复。停用或换群后，旧提醒会被跳过。

## 用最小笔记核对四条消息 {#verify}

先按[准备示例](../../examples/notes.md#准备示例)构建仓库。选择本机的一个测试资料目录、一位允许接收测试消息的好友和一个测试群。用本机文件保存配置，两个宿主读取同一份文件。

以下 PowerShell 命令从仓库根目录执行。先在仓库外的 `$HOME/onebot-test.json` 写入下列 JSON，将地址和两个编号换成实际值。服务启用鉴权时，添加字符串字段 `"token"`，值只填 token 本身。

```json
{
  "baseUrl": "http://127.0.0.1:5700",
  "user_id": "123456789",
  "group_id": "987654321"
}
```

```powershell
$configFile = Join-Path $HOME 'onebot-test.json'
$notesDir = Join-Path $HOME 'noyau-onebot-test-notes'
pnpm --filter @noyau-example/desktop exec electron . "--data-dir=$notesDir" "--onebot-config=$configFile"
```

1. 在桌面主窗口新建并保存一条笔记。只勾选「笔记」，点击一次「导出到文件」。确认「已导出 1 条记录」，在「QQ 导出提醒」顶部记下好友、群各自的完整正文和同一行的 `message_id`。
2. 在好友和群会话分别核对正文。其中应有「桌面 App 已导出 1 条记录」、对应目标和刚记下的时间。关闭桌面窗口并等进程退出。
3. 在同一终端用下方命令启动 Server，打开终端打印的本机地址。导出前，核对「QQ 导出提醒」中桌面的两条记录及编号。只勾选「笔记」，再点击一次「导出到文件」。分别在两处会话核对「独立 Server 已导出 1 条记录」、目标及本次时间，记下另外两个编号。

```powershell
pnpm serve "$notesDir" 3210 "--onebot-config=$configFile"
```

4. 按 `Ctrl+C` 停服，再用原命令打开桌面 App。核对四条记录及编号，确认两个会话均只有本轮预期的两条消息。验收时可用下表记录实际值。

| 发送端 | 会话 | 消息编号 | 已核对的正文与时间 |
| --- | --- | --- | --- |
| 桌面 App | 好友 | | |
| 桌面 App | 群 | | |
| 独立 Server | 好友 | | |
| 独立 Server | 群 | | |

若要复验鉴权拒绝，在启用鉴权的测试服务上，临时改用无效 token 并重启示例。再次导出后文件仍生成，提醒记录应显示「发送失败」和 HTTP 状态码。服务仅异步受理、缺消息编号或等候回执时超时、断线，记录会显示「结果待确认」。切换运行端可读回这些结果，打开页面只会查询记录。

[渠道配置与回执](./api.md)
