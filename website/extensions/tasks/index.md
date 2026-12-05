# Tasks：运行后台任务

在共享产品入口声明一个任务，每隔十秒保存一条「运行记录」。桌面 App 和独立 Server 复用这份声明，谁持有资料目录就由谁调度。

任务在 Node.js 端运行，关闭浏览器页面后仍会继续；退出 Server 或桌面 App 后停止。本页先演示定时保存，再说明如何处理换端和中断。

## 安装与接入

沿用快速上手中的页面和两个启动脚本。在产品根目录安装与宿主版本一致的扩展包和模型契约。[快速上手](../../guide/quick-start.md)

本例会替换 `product.cjs`，建议使用快速上手项目的副本。在已有产品中接入时，保留自己的模块，再加入 `tasks` 模块。

```sh
pnpm add --save-exact @rain-noyau/tasks@0.1.0 @rain-noyau/extension-contract@0.1.0
```

将产品入口改为以下内容。`journal` 模块负责保存和读取记录。任务调用同一个保存操作，把本次触发的标识写入记录。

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

## 运行并查看记录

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

记下一条记录的 `trigger`。按 `Ctrl+C` 停服，等终端返回后，用 `pnpm exec electron desktop.cjs` 打开同一资料目录。在桌面窗口的开发者工具再执行上面的查询，应能读到刚才的记录和标识。

只使用 Server 时，可以重新运行 `node server.cjs`，再执行相同的查询。记录保存在资料目录中，重启后仍可读取。

已记为 `pending` 的触发会在接管后用原标识执行。两端都关闭期间错过的定时触发会跳过。桌面端就绪十秒后会产生一次新触发，它有自己的标识。

## 让中断的任务安全重试

如果记录已保存，而进程在任务完成状态写入前退出，接管端会将该标识列为 `unconfirmed`。这表示需要产品核对结果。

要让接管端自动重试，产品必须先保证同一任务标识重复执行时不会多写一条记录。将 `journal` 中的 `save` 方法替换为下面的实现：

```js
save(draft, use) {
  const entries = use(Entry)
  if (entries.get({ trigger: draft.trigger }).length === 0) entries.create(draft)
},
```

再用下面的声明替换原来的 `const tasks = …`，增加 `safeToRetry: true`。产品入口仍然注册 `[journal, tasks]`。

```js
const tasks = createTasksModule([{
  name: 'record-uptime',
  safeToRetry: true,
  trigger: every(10_000),
  async run({ id, call }) {
    await call('journal', 'save', { text: '运行记录', trigger: id })
  },
}])
```

查询标识与写入记录在同一次模块操作中提交。即使接管端再次调用 `run`，同一标识也只有一条运行记录。用前面的两张表核对，业务记录的 `trigger` 对应任务的 `id`。任务表出现 `completed` 后，下一端会跳过这次触发。

如果任务还会发送消息或访问外部服务，也要分别确认这些步骤能否按原标识安全重试。完整的状态含义和恢复规则见 [Tasks API](./api.md#tasks-list)。
