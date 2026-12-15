# 定时执行后台任务 {#用后台任务保存资料}

在共享产品入口声明一个任务，每隔十秒保存一条「运行记录」。桌面 App 和独立 Server 复用这份声明，谁持有资料目录就由谁调度。

## 安装与接入

沿用快速上手中的页面和两个启动脚本。在产品根目录安装与宿主版本一致的扩展包和模型契约。[快速上手](../../guide/quick-start.md)

```sh
pnpm add --save-exact @rain-noyau/tasks@0.6.0 @rain-noyau/extension-contract@0.6.0
```

将 `product.cjs` 改为以下内容。`journal` 模块负责保存和读取记录。任务调用同一个保存操作，把本次触发的标识写入记录。

```js [product.cjs]
const { join } = require('node:path')
const { defineModel } = require('@rain-noyau/extension-contract')
const { createTasksModule, every } = require('@rain-noyau/tasks')

const Entry = defineModel('entry', { text: '', trigger: '' })
const journal = {
  id: 'journal',
  models: [Entry],
  operations: {
    save(draft, use) { use(Entry).create(draft) },
    list(_, use) { return use(Entry).get({}) },
  },
}
const tasks = createTasksModule([{
  name: 'record-uptime',
  trigger: every(10_000),
  async run({ id, call }) {
    await call('journal', 'save', { text: '运行记录', trigger: id })
  },
}])

module.exports = { page: join(__dirname, 'ui'), modules: [journal, tasks] }
```

## 查询运行记录

运行 `node server.cjs`，打开终端显示的本机地址。等十秒后，在产品页控制台执行以下代码。两张表里应能找到同一个任务标识。第一张表中 `text` 为「运行记录」，第二张表中对应的 `status` 为 `completed`。

```js
async function list(module) {
  const response = await fetch('/api/modules/' + module + '/list', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: 'null',
  })
  if (!response.ok) throw new Error(await response.text())
  return (await response.json()).data
}
console.table(await list('journal'))
console.table(await list('tasks'))
```

## 从另一端核对结果

记下一条记录的 `trigger`。按 `Ctrl+C` 停服，等终端返回后，用 `pnpm exec electron desktop.cjs` 打开同一资料目录。在桌面窗口的开发者工具再执行上面的查询，应能读到刚才的记录和标识。

如果只安装了独立 Server，可以在停服后重新运行 `node server.cjs`。打开终端打印的地址，在页面控制台执行同样的查询，核对刚才记下的标识。

已记为 `pending` 的触发会在接管后用原标识执行。两端都关闭期间错过的定时触发会跳过。桌面端就绪十秒后会产生一次新触发，它有自己的标识。

## 让中断的任务安全重试

如果记录已保存，而进程在任务完成状态写入前退出，接管端会将该标识列为 `unconfirmed`。要让接管端自动重试，先把上例中 `journal.operations.save` 改为按标识保存一次，再为任务声明 `safeToRetry: true`。

```js
journal.operations.save = (draft, use) => {
  const entries = use(Entry)
  if (entries.get({ trigger: draft.trigger }).length === 0) entries.create(draft)
}

const recoverableTasks = createTasksModule([{
  name: 'record-uptime',
  safeToRetry: true,
  trigger: every(10_000),
  async run({ id, call }) {
    await call('journal', 'save', { text: '运行记录', trigger: id })
  },
}])

module.exports = { page: join(__dirname, 'ui'), modules: [journal, recoverableTasks] }
```

查询标识与写入记录在同一次模块操作中提交。即使接管端再次调用 `run`，同一标识也只有一条运行记录。用前面的两张表核对，业务记录的 `trigger` 对应任务的 `id`。任务表出现 `completed` 后，下一端会跳过这次触发。

如果任务还会发送消息，请先确认重试时能避免重复发送。按任务标识只保存一次运行记录，仍可能在重试时再次调用推送渠道。遇到回执丢失时，先[核对发送记录](../push/index.md#push-result)。

[任务方法与状态](./api.md) · [HTTP 端点](./http.md)
