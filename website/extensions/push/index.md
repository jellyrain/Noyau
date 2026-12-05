# Push：通过渠道发送消息

这个例子把提醒投递到本机的值班收件箱。产品页发起一次发送，自写渠道向文件追加一条消息并返回编号。切换到另一个运行端后，你可以用同一编号核对发送记录。

`@rain-noyau/push` 是推送规范包，负责统一调用渠道并保存结果。实际投递由推送实现包完成。本例自己编写一个渠道，便于你在本机看清一次发送的过程。

## 在产品入口注册渠道

沿用快速上手的 `desktop.cjs` 和 `server.cjs`。在产品根目录安装与宿主版本一致的推送规范包，并创建示例收件箱。[快速上手](../../guide/quick-start.md)

本例会替换 `product.cjs`，并把构建结果写入 `ui`。建议在快速上手项目的副本中操作。只使用 Server 时，可以跳过桌面验证。

```sh
pnpm add --save-exact @rain-noyau/push@0.1.0
pnpm add -D vite
mkdir inbox
```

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

两个运行端加载同一份产品入口。

这个最小入口只注册 `push`。在已有产品中接入时，将创建的推送模块加入原来的 `modules`。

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

页面中的目标固定为「值班组」，消息固定为「笔记导出完成」。点击按钮会实际发送一次提醒；查看记录时使用 `listPushRecords()`。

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
        const saved = await sendPush({ channel: 'inbox', target: '值班组', message: '笔记导出完成' })
        records.textContent = JSON.stringify(saved, null, 2)
        await refresh()
      } catch (error) {
        records.textContent = error.message + '。重新打开页面可查询已保存的记录。'
      } finally {
        button.disabled = false
      }
    }
    refresh().catch(error => { records.textContent = '读取记录失败：' + error.message })
  </script>
</html>
```

在产品根目录构建页面并启动 Server。

```sh
pnpm exec vite build push-page --outDir ../ui
node server.cjs
```

1. 打开终端打印的地址，点击「通知值班组」。页面显示 `accepted` 和 `receipt`，打开 `inbox/messages.jsonl` 可核对同一编号及消息正文。
2. 按 `Ctrl+C` 停服，运行 `pnpm exec electron desktop.cjs`。桌面页面会显示刚才的记录，收件箱里仍只有一条消息。
3. 暂时将 `inbox` 目录改名，再点击一次。页面新增一条 `unavailable` 记录并显示原因。产品可据此结束提醒，或明确选择另一个已注册的渠道。

## 读取发送结果

`sendPush()` 返回记录后，检查 `result.status` 再向用户说明结果。

| 状态 | 页面可以如何呈现 |
| --- | --- |
| `accepted` | 渠道已按约定接受消息，可显示 `receipt` 供核对。 |
| `unavailable` | 本端无法使用该渠道，显示 `reason`。 |
| `failed` | 渠道明确报告失败，显示 `reason`。 |
| `unconfirmed` | 尚无可核对的回执，提示用户核对接收端的实际结果。 |

每次调用 `sendPush()` 都会创建一次新发送。请求断开后，先用 `listPushRecords()` 查询已保存的记录，避免把重新发送当作查询结果。切换运行端或打开页面只会读取记录。

[渠道与调用方法](./api.md) · [HTTP 端点](./http.md)
