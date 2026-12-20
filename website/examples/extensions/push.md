# 通过自写渠道发送提醒

这个例子把提醒投递到本机的值班收件箱。产品页选择目标和消息，自写渠道向文件追加一条消息并返回编号。切换到另一个运行端后，你可以用同一编号核对发送记录。

## 安装推送规范包

沿用记事页的 `desktop.cjs` 和 `server.cjs`。在产品根目录安装与宿主版本一致的推送规范包，并创建示例收件箱。[记事页](../notepad.md)

```sh
pnpm add --save-exact @rain-noyau/push@0.8.0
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

要向 QQ 好友或群发送提醒，可以在同一个注册入口接入 OneBot 实现包。[发送与核对 QQ 提醒](../../extensions/push-qq-onebot/index.md)

## 在页面分别管理收件箱与 OneBot {#managed}

沿用前面的 `inbox.cjs`。在产品根目录安装 OneBot 实现包，准备一个允许测试的群和对应的 [OneBot 服务](../../extensions/push-qq-onebot/index.md)。没有服务时也能运行页面、配置渠道和测试本地收件箱。

```sh
pnpm add --save-exact @rain-noyau/push-qq-onebot@0.8.0
```

把产品入口换成下面的代码。服务地址和鉴权信息由产品提供。两端都使用 `managed: true`，每个渠道只向当前启用的目标发送。这个示例允许桌面 App 和 Server 本机页面管理渠道，局域网访客不能更改目标或发起测试。普通即时发送 `send` 仍只供后台调用。

```js [product.cjs]
const { join } = require('node:path')
const { createPushModule } = require('@rain-noyau/push')
const { createOneBotChannel } = require('@rain-noyau/push-qq-onebot')
const inbox = require('./inbox.cjs')

const local = {
  ...inbox,
  validateTarget(target) {
    if (target !== '值班组') return '收件箱只接受值班组的消息'
  },
  testConnection() {
    return inbox.availability()
  },
}
const qq = createOneBotChannel({
  baseUrl: process.env.ONEBOT_URL ?? 'http://127.0.0.1:5700',
  token: process.env.ONEBOT_TOKEN,
})

module.exports = {
  page: join(__dirname, 'ui'),
  modules: [createPushModule([local, qq], { managed: true })],
  managementAccess: {
    push: {
      channels: 'local', configure: 'local', setEnabled: 'local',
      testConnection: 'local', testSend: 'local',
    },
  },
}
```

用下方示例替换 `push-page/index.html`。连接检查和发送测试消息有各自的按钮。输入框用于保存目标和查询历史，测试消息只发给后台已保存的目标。

<<< ../../../src/examples/push/index.html

在产品根目录重新构建并启动 Server。

```sh
pnpm exec vite build push-page --outDir ../ui
node server.cjs
```

1. 选择「值班收件箱」，保存「值班组」后点击「启用」。点击「测试连接」，可写时显示 `available: true`，收件箱不会增加消息。
2. 点击「向已保存目标发送测试消息」，核对 `inbox/messages.jsonl` 中的「测试提醒」和页面上的回执。点击「查询输入目标的历史」可再次查看它。
3. 选择「OneBot 群聊」，填写测试群号，保存并启用。连接检查通过后再发送一次测试消息。核对群里的消息和页面中的 `receipt`。服务地址、鉴权或连接异常时，先按提示修复，回执待确认时先检查收件记录。
4. 停用 OneBot，切回收件箱。它仍处于启用状态，之前的回执也还在。停服并运行 `pnpm exec electron desktop.cjs`，桌面页面显示原配置和本端可用性。以后更换群号时，可以输入旧群号直接查询历史，无需把目标改回去。
5. 要让本机页面只能检查连接，移除 `testSend: 'local'` 并重启。再点击发送测试消息的按钮会显示 `403`，没有新消息。直接请求[测试发送端点](../../extensions/push/http.md)同样会被拒绝。

## 让提醒随业务保存一起生效 {#reliable}

当你要在保存检查进度的同时登记提醒，可以在同一次业务操作里调用 `registerPush()`。即使保存后立刻退出，下次接管同一资料目录时，运行端也能找到待发消息。只需要即时发送的产品可以继续使用前面的写法。

沿用最初的 `inbox.cjs` 和「通知值班组」页面。在示例项目根目录安装与宿主版本一致的模型契约包。

```sh
pnpm add --save-exact @rain-noyau/extension-contract@0.8.0
```

将产品入口换成下面的代码。这个例子把作品第 6 集的更新写入进度和事件，按作品和集数生成稳定的推送去重键。

```js [product.cjs]
const { join } = require('node:path')
const { defineModel } = require('@rain-noyau/extension-contract')
const { createPushModule, registerPush } = require('@rain-noyau/push')
const inbox = require('./inbox.cjs')

const Progress = defineModel('progress', { episode: 0 })
const Event = defineModel('event', { episode: 0, message: '' })
const updates = {
  id: 'updates',
  models: [Progress, Event],
  operations: {
    save(_, use) {
      const episode = 6
      const message = '第6集已更新'
      const progress = use(Progress)
      if (!progress.update({}, { episode })) progress.create({ episode })
      const events = use(Event)
      if (!events.get({ episode }).length) events.create({ episode, message })
      return registerPush(use, {
        channel: 'inbox', target: '值班组', dedupKey: 'series:' + episode, message,
      })
    },
    read(_, use) {
      return { progress: use(Progress).get({}), events: use(Event).get({}) }
    },
  },
}

module.exports = {
  page: join(__dirname, 'ui'),
  modules: [updates, createPushModule([inbox], { reliable: true })],
  managementAccess: { push: { clearHistory: 'local', detail: 'local' } },
}
```

确保 `inbox` 目录可写。重新启动 Server，打开本机产品页，在浏览器控制台运行以下代码。

```js
async function post(path, input = null) {
  const response = await fetch('/api/modules/' + path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
  })
  if (!response.ok) throw new Error(await response.text())
  return (await response.json()).data
}
const saved = await post('updates/save')
console.log(saved.id, saved.result.status)
console.log(await post('updates/read'))
console.log(await post('push/list'))
```

第一次保存返回 `pending`，表示进度、事件和待发消息已一起保存。此时业务进度为 6，事件只有一条。稍后再次运行 `await post('push/list')`，找到相同 `id` 的记录，它的 `result.status` 应为 `accepted`，收件箱文件中多出一行对应的消息。

再运行 `await post('updates/save')`，返回同一个 `id` 和已记录的回执，收件箱不会再增加一条消息。要给另一组发送同一提醒，在同一操作里再次调用 `registerPush()` 并传入另一个 `target`，同时让示例渠道接受该目标。

只在示例资料目录中运行 `await post('push/clearHistory')`。这会清理已结束的发送记录。用相同内容再次保存仍会取得原记录，新发送需换用新的去重键。若沿用原键却更改正文，本次保存失败，进度、事件和新提醒都会撤销。

## 换端后核对待发消息 {#handoff}

沿用可靠推送示例，把 `episode` 改为 `7`，并把 `message` 改为 `'第7集已更新'`。暂时把示例的 `inbox` 目录改名，运行 `pnpm exec electron desktop.cjs`。在桌面页面的控制台中重新定义上面的 `post()`，调用 `await post('updates/save')`。稍后运行 `await post('push/list')`，新记录为 `pending`，`attempts` 为 `0`，`reason` 说明当前机器缺少可写的收件箱。

退出桌面 App，恢复目录名，再用 `node server.cjs` 启动 Server。无需打开网页，`inbox/messages.jsonl` 就会多出一条第 7 集的提醒。再次打开产品页面，核对同一 `id` 的记录，状态应为 `accepted`，`attempts` 为 `1`。接管时会沿用已保存的回执，再次启动不会多写一条消息。

## 缺少凭据时保留待发消息 {#credentials}

以群 A 和群 B 为例，用[凭据示例](./credentials.md#准备示例)的本机接收服务模拟两个群，不需要真实账号。按示例准备密钥，启动 `receiver.cjs`。在产品根目录安装凭据包。

```sh
pnpm add --save-exact @rain-noyau/credentials@0.8.0
```

使用空的示例资料目录。将以下代码写入 `product.cjs`。每条提醒有自己的编号，示例把这个编号同时用作推送去重键。接收服务只接受 `demo1` 和 `demo2` 两个测试值。

```js [product.cjs]
const { join } = require('node:path')
const { homedir } = require('node:os')
const { readFile } = require('node:fs/promises')
const { createCredentialsModule } = require('@rain-noyau/credentials')
const { createPushModule, registerPush } = require('@rain-noyau/push')

const credentials = createCredentialsModule({
  local: {
    directory: join(homedir(), '.noyau-push-demo'),
    key: () => readFile(join(homedir(), '.noyau-demo.key')),
  },
})
const bot = {
  id: 'bot',
  credentialRefs: ['group-bot'],
  validateTarget(target) {
    if (!['群 A', '群 B'].includes(target)) return '请指定群 A 或群 B'
  },
  availability() { return { available: true } },
  async send({ target, message }, signal, id, credential) {
    const response = await fetch('http://127.0.0.1:45210', {
      method: 'POST', signal, redirect: 'error', body: JSON.stringify({ target, message }),
      headers: { authorization: 'Bearer ' + credential.value },
    })
    if (response.status === 204) return { status: 'accepted', receipt: 'HTTP 204' }
    if (response.status === 403) return { status: 'failed', reason: '授权被拒绝' }
    return { status: 'unconfirmed', reason: '请核对接收记录' }
  },
}
const updates = {
  id: 'updates',
  operations: {
    save({ target, number }, use) {
      return registerPush(use, {
        channel: 'bot', target, dedupKey: String(number), message: '提醒 ' + number,
      })
    },
  },
}
module.exports = {
  page: join(__dirname, 'ui'),
  modules: [updates, credentials, createPushModule([bot], { managed: true, reliable: true, credentials })],
  managementAccess: {
    push: { configure: 'local', setEnabled: 'local', channels: 'local' },
    credentials: { set: 'local', remove: 'local' },
  },
}
```

用 `node server.cjs` 启动 Server。打开本机产品页，在控制台运行以下代码。

```js
async function call(path, input = null) {
  const response = await fetch('/api/modules/' + path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
  })
  if (!response.ok) throw new Error(await response.text())
  return (await response.json()).data
}
const configure = target => call('push/configure', { channel: 'bot', target, credentialRef: 'group-bot' })
const enable = enabled => call('push/setEnabled', { channel: 'bot', enabled })
const save = (target, number) => call('updates/save', { target, number })
const authorize = () => call('credentials/set', { ref: 'group-bot', value: 'demo1' })
const revoke = () => call('credentials/remove', { ref: 'group-bot' })
await configure('群 A')
await enable(true)
await save('群 A', 1)
await call('push/list')
```

1. 稍后再次执行 `await call('push/list')`。第 1 条为 `pending`，`reason` 提示重新授权，`attempts` 仍为 0。运行 `await authorize()` 后等几秒，同一条记录变为 `accepted`，接收端打印「授权版本 1」。
2. 依次运行 `await revoke()`、`await save('群 A', 2)`、`await enable(false)`。用 `await call('push/list', { target: '群 A' })` 查看第 2 条记录，它因渠道停用变为 `skipped`。
3. 依次运行 `await enable(true)`、`await save('群 A', 3)`、`await configure('群 B')`。第 3 条记录因换群变为 `skipped`。再次运行 `await authorize()`，两个群都不会收到第 2、3 条消息。调用 `await save('群 B', 4)`，接收端才会再打印一次「授权版本 1」。在历史中核对第 4 条的目标为群 B。
4. 停服后改用[外部来源](./credentials.md#换到没有本机凭据库的环境)，将示例条件改成 `ref === 'group-bot'`。先移走测试文件，启动 Server，在页面重新定义上述函数，运行 `await save('群 B', 5)`。第 5 条会保持待发。在产品根目录恢复只含 `demo2` 的 `demo-token.txt`，无需刷新页面，接收端会打印「授权版本 2」。

只在这个示例里使用控制台写入模拟凭据。正式产品应通过[密码输入框](./credentials.md#在页面更换凭据)或可信的外部来源重新授权。只把引用放进渠道配置，不要将凭据写入目标、消息、去重键或错误详情。

## 模拟渠道收到消息后丢失回执 {#lost-receipt}

只有渠道能按同一提醒编号去重时，才可声明 `deduplicates: true`。例如，下面用独立的 SQLite 文件模拟收件箱，把提醒编号作为主键。保存成功后，第一次故意抛错。再次收到相同编号时，收件箱直接返回原回执。

```js [inbox.cjs]
const { randomUUID } = require('node:crypto')
const { join } = require('node:path')
const { DatabaseSync } = require('node:sqlite')

const inbox = new DatabaseSync(join(__dirname, 'demo-inbox.sqlite'))
inbox.exec('CREATE TABLE IF NOT EXISTS letters (id TEXT PRIMARY KEY, target TEXT, message TEXT)')
const receive = inbox.prepare('INSERT OR IGNORE INTO letters VALUES (?, ?, ?)')

module.exports = {
  id: 'inbox',
  deduplicates: true,
  availability() {
    return { available: true }
  },
  send({ target, message }, signal, reminderId) {
    const id = reminderId ?? randomUUID()
    const saved = receive.run(id, JSON.stringify(target), message)
    if (saved.changes) throw new Error('模拟回执丢失')
    return { status: 'accepted', receipt: id }
  },
}
```

把可靠推送示例的集数和消息改成第 8 集，重启后调用 `await post('updates/save')`。稍后用 `await post('push/list')` 核对新提醒，`attempts` 为 `2`，`result.status` 为 `accepted`。在产品根目录运行以下命令，收件箱中对应的消息只有一条。

```sh
node -e "const { DatabaseSync } = require('node:sqlite'); console.log(new DatabaseSync('demo-inbox.sqlite').prepare('SELECT * FROM letters').all())"
```

## 按消息编号核对每一次投递 {#detail}

沿用上面的模拟收件箱和[可靠推送示例](#reliable)里的 `post()`。产品入口用 `detail: 'local'` 单独允许桌面 App 和独立 Server 本机页面查看详情。在本机页面控制台运行以下代码。

```js
const records = await post('push/list', { channel: 'inbox', target: '值班组' })
const { id } = records.find(item => item.dedupKey === 'series:8')
const { record, attempts } = await post('push/detail', { id })
console.log(record.channel, record.target, record.result.status)
console.table(attempts.map(({ attempt, startedAt, endedAt, result }) => ({
  attempt,
  start: startedAt === null ? '未知' : new Date(startedAt).toLocaleString(),
  end: endedAt === null ? '未知' : new Date(endedAt).toLocaleString(),
  status: result.status,
  reply: result.receipt ?? result.reason,
})))
```

自动重试完成后，控制台显示 `inbox`、值班组和 `accepted`。表格有两行。第一次为 `unconfirmed`，原因是「模拟回执丢失」。第二次为 `accepted`，回执与消息编号相同，表示渠道已受理，无法证明用户已读。退出后让另一端接管同一资料目录，重新定义 `post()` 并执行查询，两行仍可核对。查询不会向收件箱写入消息。

删除 `deduplicates: true` 后，再换一个集数试一次。收件箱仍能收到消息，但运行端只尝试一次，记录保留为 `unconfirmed`。请用记录的 `id` 查收件箱，确认实际结果后再决定是否补发。

## 只重试一条失败消息 {#manual-retry}

检查进度已经保存，收件箱却明确拒收了消息。你可以在用户确认后只重试这一条，保留原消息编号和每次结果。

沿用[可靠推送示例](#reliable)，把 `episode` 改为 `9`，把 `message` 改为 `'第9集已更新'`。在 `managementAccess.push` 中保留 `detail: 'local'`，加上 `retry: 'local'`。将 `inbox.cjs` 换成下面的模拟渠道，它拒收第一次请求，第二次返回原编号作为回执。

```js [inbox.cjs]
const refused = new Set()

module.exports = {
  id: 'inbox',
  availability: () => ({ available: true }),
  send({ target, message }, signal, id) {
    console.log(id, target, message)
    if (!refused.has(id)) {
      refused.add(id)
      return { status: 'failed', reason: '模拟拒收' }
    }
    return { status: 'accepted', receipt: id }
  },
}
```

重启 Server，在本机产品页控制台重新定义 `post()`，执行 `await post('updates/save')`。等终端打印消息后，在页面查询这次失败，再模拟两个页面同时提交。

```js
const rows = await post('push/list', { channel: 'inbox' })
const failed = rows.find(row => row.dedupKey === 'series:9' && row.result.status === 'failed')
const request = { id: failed.id, attempts: failed.attempts }
const retry = () => post('push/retry', request)
console.log(await Promise.all([retry(), retry()]))
console.log(await post('push/detail', { id: failed.id }))
console.log(await post('updates/read'))
```

只有一个响应的 `retried` 为 `true`。终端总共打印两次相同的消息编号、值班组和第 9 集提醒。详情依次显示 `failed`、`accepted`，业务进度仍是 9。再次执行 `await retry()` 会收到 `retried: false`，终端不会再打印消息。

正式页面可调用 [retryPush()](../../extensions/push/api.md#manual-retry)。若重试又被拒收，先显示新原因，等用户再次选择时传入新的累计次数。缺少凭据时，补齐后仍需用户重新发起。回执丢失时，请先核对渠道记录。

## 恢复历史时跳过旧提醒 {#restore-history}

在示例项目根目录安装与宿主版本一致的导入导出包。

```sh
pnpm add --save-exact @rain-noyau/transfer@0.8.0
```

把下面的代码加到可靠推送示例的 `product.cjs` 末尾。示例只导出推送历史。要一并备份业务进度和事件，请在 `fields` 中为它们[指定导出标记](../../extensions/transfer/api.md#create-transfer-module)。

```js [product.cjs]
const { createTransferModule } = require('@rain-noyau/transfer')
const { pushHistoryFields } = require('@rain-noyau/push')

module.exports.modules.push(createTransferModule({
  product: 'updates',
  file: join(__dirname, 'history.jsonl'),
  defaultTags: ['推送历史'],
  fields: pushHistoryFields(['推送历史']),
}))
```

回到[换端示例](#handoff)，在收件箱不可用、仍有待发消息时调用 `await post('transfer/export')`。导出后退出，恢复收件箱。让示例使用另一个空资料目录启动，在页面控制台重新定义 `post()`，依次运行以下代码。

```js
await post('transfer/import')
console.log(await post('push/list'))
```

原来的待发消息显示为 `skipped`，收件箱不会收到旧提醒。原来的 `accepted`、`failed` 和 `unconfirmed` 仍可核对。即使渠道能去重，恢复的历史也不会触发自动重试。

## 判断是否需要再发一次 {#push-result}

每次调用 `sendPush()` 都会发起一次新发送。如果请求中断，先用 `listPushRecords()` 读取记录，按记录的 `id` 核对本次发送的 `result.status`。

| 状态 | 如何处理 |
| --- | --- |
| `pending` | 业务保存已生效。`attempts` 为 `0` 表示尚未开始发送，大于 `0` 表示渠道暂时未受理，正在等待重试。查看 `reason` 了解原因。 |
| `accepted` | 渠道已接受消息。用 `receipt` 核对渠道返回的凭证。 |
| `unavailable` | 本端无法使用该渠道。查看 `reason`，核对当前运行端的配置。 |
| `failed` | 渠道明确拒绝，或暂时未受理已达到自动重试上限。查看 `reason`，处理失败原因后再决定是否[手动重试这条可靠推送](#manual-retry)。 |
| `unconfirmed` | 尚未取得明确回执。先核对接收端的实际结果，避免重复发送。 |
| `skipped` | 已跳过。查看 `reason` 核对原因，例如从备份恢复的旧提醒。 |

[渠道与调用方法](../../extensions/push/api.md) · [HTTP 端点](../../extensions/push/http.md)
