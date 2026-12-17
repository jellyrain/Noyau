# 点击桌面通知回到原窗口

使用 `@rain-noyau/push-desktop`，你可以在[关窗驻留](../pack-desktop.md#tray)期间显示本机通知。点击通知会恢复原窗口，关闭通知则继续驻留。切到独立 Server 后，仍能查看设置和发送记录。

## 试用双端示例

按[准备示例](../notes.md#准备示例)构建仓库。在仓库根目录运行桌面 App。

```sh
pnpm --filter @noyau-example/desktop exec electron ../desktop-push/index.cjs
```

1. 点击「启用」和「检查本端」。系统支持通知时会显示「本端可用」。检查不会发送消息。
2. 保留「第 6 集已更新」，点击「隐藏窗口并发送」。主窗口隐藏后，系统应显示标题为「更新提醒」的通知。点击通知，原窗口恢复，输入框保留刚才的内容。页面显示回执和记录编号。
3. 修改正文，再次点击「隐藏窗口并发送」。这次关闭通知，窗口仍隐藏。从托盘菜单选择「打开」，点击「查看发送记录」。应当只有刚才的两条记录。停用后点击「立即发送」，记录会显示「渠道已停用」。
4. 重新启用通知，从托盘菜单选择「退出」，等待终端回到命令提示符。然后在仓库根目录启动独立 Server。

```sh
node src/examples/desktop-push/index.cjs
```

打开终端打印的地址。页面显示已启用，同时提示需要使用桌面 App。点击「立即发送」，本次记录为 `unavailable`。按 `Ctrl+C` 停止 Server，再次从桌面入口打开。两端共用仓库内的 `dist/desktop-push`，你可以按编号找到这条记录。重新启动或重新启用时不会补发，点击「立即发送」才会发出新通知。

::: tip 系统支持通知却没有弹窗？
先查看发送记录，再检查系统的通知权限、免打扰设置和应用配置。Windows 需要带应用标识和激活标识的开始菜单快捷方式。示例在开发时使用 `app.setAppUserModelId(process.execPath)`，请按 [Electron 的通知指南](https://www.electronjs.org/docs/latest/tutorial/notifications#windows)核对开发机和正式安装包的设置。
:::

## 接入自己的产品

在产品目录安装与运行端版本一致的包。

```sh
pnpm add --save-exact @rain-noyau/push@0.7.1 @rain-noyau/push-desktop@0.7.1
```

在共享产品入口中创建一个渠道实例。把它放进 `createPushModule()` 的渠道数组，同时赋给产品入口的 `notifications`。桌面宿主用它关联本次打开的主窗口，独立 Server 无需装载 Electron。

```js [product.cjs]
const { join } = require('node:path')
const { createPushModule } = require('@rain-noyau/push')
const { createDesktopChannel } = require('@rain-noyau/push-desktop')

const notifications = createDesktopChannel({ title: '更新提醒' })
const push = createPushModule([notifications], { managed: true })

module.exports = {
  page: join(__dirname, 'ui'),
  notifications,
  modules: [{ ...push, management: [...push.management, 'list'] }],
  managementAccess: { push: {
    configure: 'local', setEnabled: 'local', channels: 'local',
    testConnection: 'local', testSend: 'local', send: 'local', list: 'local',
  } },
}
```

这份入口只允许本机页面管理通知、发送消息和查看记录。需要关窗后继续接收通知时，给桌面入口添加 [`tray`](../../api/desktop.md#tray)。省略它仍可在主窗口打开时接收通知。

## 在页面中配置和试发

以下代码用于支持模块导入的产品页面。把配置和启用放在用户点击「启用」的处理函数中，页面重新打开时用 `listPushChannels()` 读回保存的选择。

```js
import {
  configurePushChannel, setPushChannelEnabled, listPushChannels,
  testPushConnection, sendTestPush, listPushRecords,
} from '@rain-noyau/push/client'

const channel = 'desktop'
const target = 'local'
await configurePushChannel({ channel, target })
await setPushChannelEnabled({ channel, enabled: true })
console.log(await listPushChannels())

const status = await testPushConnection({ channel })
if (status.available) {
  await sendTestPush({ channel, message: '第 6 集已更新' })
  console.log(await listPushRecords({ channel, target }))
} else {
  console.log(status.reason)
}
```

要停用本机通知，调用 `setPushChannelEnabled({ channel, enabled: false })`。其他已注册渠道保留各自的设置。

## 在后台任务完成后通知

在业务保存成功后，用[后台任务](../../extensions/tasks/api.md)提供的 `call` 即时发送。下面的代码放在任务的 `run({ call })` 中。

```js
const record = await call('push', 'send', {
  channel: 'desktop', target: 'local', message: '第 6 集已更新',
})
console.log(record.id, record.result)
```

系统拒绝通知或本端不可用时，原业务结果仍已保存。需要跨端续发的消息可另选支持[可靠推送](./push.md#reliable)的渠道。即使与这些渠道共用启用了 `reliable` 的推送模块，桌面通知也只即时尝试。

[渠道参数和回执](../../extensions/push-desktop/api.md) · [HTTP 端点](../../extensions/push-desktop/http.md)
