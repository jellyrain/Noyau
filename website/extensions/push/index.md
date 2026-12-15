# 通过自写渠道发送提醒

这个例子把提醒投递到本机的值班收件箱。产品页选择目标和消息，自写渠道向文件追加一条消息并返回编号。切换到另一个运行端后，你可以用同一编号核对发送记录。

## 安装推送规范包

沿用快速上手的 `desktop.cjs` 和 `server.cjs`。在产品根目录安装与宿主版本一致的推送规范包，并创建示例收件箱。[快速上手](../../guide/quick-start.md)

```sh
pnpm add --save-exact @rain-noyau/push@0.6.0
pnpm add -D vite
mkdir inbox
```

## 定义收件箱渠道

新建 `inbox.cjs`。渠道的标识在两端保持一致。每次发送前，渠道检查当前机器上是否有可写的收件箱目录。

```js [inbox.cjs]
const { randomUUID } = require('node:crypto')
const { constants } = require('node:fs')
const { access, appendFile } = require('node:fs/promises')
const { join } = require('node:path')
const directory = join(__dirname, 'inbox')

module.exports = {
  id: 'inbox',
  async availability() {
    try {
      await access(directory, constants.W_OK)
      return { available: true }
    } catch {
      return { available: false, reason: '本机缺少可写的 inbox 目录' }
    }
  },
  async send({ target, message }) {
    if (target !== '值班组') return { status: 'failed', reason: '收件箱只接受值班组的消息' }
    const receipt = randomUUID()
    const line = JSON.stringify({ receipt, target, message })
    await appendFile(join(directory, 'messages.jsonl'), line + '\n')
    return { status: 'accepted', receipt }
  },
}
```

## 在产品入口注册渠道

将 `product.cjs` 改为以下内容。两个运行端加载同一份产品入口。

```js [product.cjs]
const { join } = require('node:path')
const { createPushModule } = require('@rain-noyau/push')
const inbox = require('./inbox.cjs')

module.exports = {
  page: join(__dirname, 'ui'),
  modules: [createPushModule([inbox])],
}
```

## 从产品页发送并核对

新建 `push-page/index.html`。打开页面时先读取记录，只在点击按钮时发送。接入自己的导出流程时，在导出成功后调用 `sendPush()`，将提醒结果与导出结果分别呈现。

```html [push-page/index.html]
<!doctype html>
<html lang="zh-CN">
  <meta charset="utf-8">
  <title>值班提醒</title>
  <button id="send">通知值班组</button>
  <pre id="records"></pre>
  <script type="module">
    import { listPushRecords, sendPush } from '@rain-noyau/push/client'
    const records = document.querySelector('#records')
    const button = document.querySelector('#send')
    async function refresh() {
      records.textContent = JSON.stringify(await listPushRecords(), null, 2)
    }
    button.onclick = async () => {
      button.disabled = true
      try {
        await sendPush({ channel: 'inbox', target: '值班组', message: '笔记导出完成' })
        await refresh()
      } catch (error) {
        records.textContent = error.message + '。重新打开页面可查询已保存的记录。'
      } finally {
        button.disabled = false
      }
    }
    refresh().catch(error => {
      records.textContent = '读取记录失败，' + error.message
    })
  </script>
</html>
```

## 核对消息和发送记录

在产品根目录构建页面并启动 Server。构建结果会写入 `ui`，请使用示例项目的副本。

```sh
pnpm exec vite build push-page --outDir ../ui
node server.cjs
```

1. 打开终端打印的地址，点击「通知值班组」。页面显示 `accepted` 和 `receipt`，打开 `inbox/messages.jsonl` 可核对同一编号及消息正文。
2. 按 `Ctrl+C` 停服，运行 `pnpm exec electron desktop.cjs`。桌面页面会显示刚才的记录，收件箱里仍只有一条消息。
3. 暂时将 `inbox` 目录改名，再点击一次。页面新增一条 `unavailable` 记录并显示原因。产品可据此结束提醒，或明确选择另一个已注册的渠道。

要向 QQ 好友或群发送提醒，可以在同一个注册入口接入 OneBot 实现包。[发送与核对 QQ 提醒](../push-qq-onebot/index.md)

## 判断是否需要再发一次 {#push-result}

每次调用 `sendPush()` 都会发起一次新发送。如果请求中断，先用 `listPushRecords()` 读取记录，按记录的 `id` 核对本次发送的 `result.status`。

| 状态 | 如何处理 |
| --- | --- |
| `accepted` | 渠道已接受消息。用 `receipt` 核对渠道返回的凭证。 |
| `unavailable` | 本端无法使用该渠道。查看 `reason`，核对当前运行端的配置。 |
| `failed` | 渠道明确报告失败。查看 `reason`，处理失败原因后再决定是否重发。 |
| `unconfirmed` | 尚未取得明确回执。先核对接收端的实际结果，避免重复发送。 |

[渠道与调用方法](./api.md) · [HTTP 端点](./http.md)
