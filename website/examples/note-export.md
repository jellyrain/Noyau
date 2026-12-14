# 从保存到定时导出

你可以先让用户保存一条笔记，等需要备份时再加上导出按钮，最后让后台任务每天做同一件事。下面复用[最小笔记](./notes.md#准备示例)的编辑器和业务模块。三步共用一份产品入口，每步选桌面 App 或独立 Server 运行即可。

先按「准备示例」构建仓库。以下命令都在仓库根目录执行。如果还没有 `dist` 目录，先运行 `mkdir dist`。示例从同一次构建加载各包。在自己的项目中，请用精确版本锁定所选运行端和扩展包，并核对两端的 Noyau 版本相同。

## 第一步，保存并重开

把下面的代码写入 `dist/steps.cjs`。先只注册笔记模块。`noteModule` 提供标题、正文和读写操作，`page` 指向已经构建好的 Vue 编辑器。

```js [dist/steps.cjs]
const { join } = require('node:path')
const { noteModule } = require('../src/examples/notes/dist/note-module')

const name = process.argv.at(-1)
const directory = join(__dirname, name)
const modules = [noteModule]
const product = { page: join(__dirname, '../src/examples/notes/dist/ui/vue'), modules }

if (process.versions.electron) {
  const { runDesktop } = require('../src/packages/desktop')
  runDesktop(product, directory)
} else {
  const { serve } = require('../src/packages/server')
  serve(product, directory).then(server => {
    console.log(server.url)
    process.once('SIGINT', () => server.close())
  })
}
```

命令末尾的 `source` 指向 `dist/source`。首次运行请使用空目录。下面两条命令任选一条，此后重开时沿用原命令。

```sh [桌面 App]
pnpm --filter @noyau-example/desktop exec electron ../../../dist/steps.cjs source
```

```sh [独立 Server]
node dist/steps.cjs source
```

在桌面主窗口或终端打印的本机地址（默认 `http://127.0.0.1:3210`）打开编辑器。点击「新建」，输入标题「首条笔记」、正文「原文 A」，点击「保存」。编辑器把这版草稿交给 `notes/save`。只有回执对应当前草稿时，页面才显示「已保存」。

看到「已保存」后关闭窗口，或在 Server 终端按 `Ctrl+C`。等命令提示符出现，再次运行原命令。打开「首条笔记」，正文应为「原文 A」。退出后继续。

## 第二步，手动导出

在 `const modules = [noteModule]` 后插入下面两行。`notesTransfer` 用 [Transfer](../extensions/transfer/index.md) 给标题、正文等字段加上「笔记」导出标记。`deliveryModule` 提供编辑器中另一个可选的「设置」分类，这次不导出它。

```js [dist/steps.cjs]
const { notesTransfer, deliveryModule } = require('../src/examples/notes/dist/transfer')
modules.push(deliveryModule, notesTransfer(directory))
```

1. 用第一步的桌面命令或 `node dist/steps.cjs source` 重开原目录。在「手动导出与导入」中只勾选「笔记」，口令留空，点击「导出到文件」。按钮调用 `transfer/export`，参数是 `{ tags: ['笔记'] }`。
2. 看到「已导出 1 条记录」后退出。将 `dist/source.noyau-export.jsonl` **改名**为 `dist/manual.noyau-export.jsonl`。这样能把这次的包和接下来的定时导出分开。
3. 任选下面一条命令打开新的空目录 `dist/manual`。点击「从文件导入」。应看到「已导入 1 条记录」，标题和正文仍是「首条笔记」和「原文 A」。退出。

```sh [桌面 App]
pnpm --filter @noyau-example/desktop exec electron ../../../dist/steps.cjs manual
```

```sh [独立 Server]
node dist/steps.cjs manual
```

## 第三步，注册定时任务

把下面的代码加在 `modules.push(deliveryModule, notesTransfer(directory))` 后面。只在源目录注册任务，避免读回时覆盖待导入的包。任务和按钮调用同一个导出操作。

```js [dist/steps.cjs]
const { createTasksModule, every } = require('../src/packages/tasks')
if (name === 'source') {
  modules.push(createTasksModule([{
    name: '导出笔记',
    trigger: every(86_400_000),
    async run({ id, call }) {
      await call('transfer', 'export', { tags: ['笔记'] })
      console.log('已导出笔记', id)
    },
  }]))
}
```

`every(86_400_000)` 在运行期间每隔 24 小时触发一次。重开或换端后重新计时。复验时可以暂时改用 `every(10_000)`，让它在就绪十秒后触发。

1. 用第一步的桌面命令或 `node dist/steps.cjs source` 启动。保持运行，**不要点击导出按钮**。等终端打印任务标识，确认 `dist/source.noyau-export.jsonl` 重新出现。
2. 在当前产品页的开发者工具控制台运行下面的查询。按终端中的 `id` 找到「导出笔记」，等 `status` 为 `completed` 后退出。重开源目录仍可用同一标识[核对任务结果](../extensions/tasks/api.md#tasks-list)。
3. 将新包改名为 `dist/daily.noyau-export.jsonl`。把第二步导入命令末尾的 `manual` 改为 `daily`，在全新的 `dist/daily` 中点击「从文件导入」。应读回同一条「首条笔记」和「原文 A」。复验后恢复每天一次的间隔。

```js
const response = await fetch('/api/modules/tasks/list', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: 'null',
})
console.table((await response.json()).data)
```

这些步骤验证了产品入口。准备交付时，使用[最终下载文件逐包复验](./verification.md)。
