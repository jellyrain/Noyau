# 定时执行后台任务 {#用后台任务保存资料}

在共享产品入口声明一个任务，每隔十秒保存一条「运行记录」。桌面 App 和独立 Server 复用这份声明，谁持有资料目录就由谁调度。

如果你希望用户自己设置每日、每周或固定间隔的执行计划，可以直接试用[检查更新示例](#daily)。

## 安装与接入

在[记事页](../notepad.md)的项目根目录安装 Tasks。记事页已经安装了用来声明模型的 `extension-contract`。

```sh
pnpm add --save-exact @rain-noyau/tasks@0.7.1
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

module.exports = { page: join(__dirname, 'ui'), modules: [require('./notes.cjs'), journal, tasks] }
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

已记为 `pending` 的触发会在接管后用原标识执行。两端都关闭期间错过的 `every()` 触发会跳过。桌面端就绪十秒后会产生一次新触发，它有自己的标识。

## 让用户设置执行计划 {#daily}

先按[准备示例](../notes.md#准备示例)构建仓库。在仓库根目录启动桌面 App。这个示例用 `src/examples/plans/release.json` 模拟更新源，两端共用 `dist/plans` 保存计划和检查记录。

```sh
pnpm --filter @noyau-example/desktop exec electron ../plans/index.cjs
```

1. 保留默认的 `09:00` 和 `Asia/Shanghai`，点击「新建计划」。页面会显示已启用的计划和下一次上海时间上午 9 点的日期。
2. 改成 `18:00`，再点一次「新建计划」。两条计划分别安排早上和傍晚的检查。试着修改第二条计划、暂停、启用或删除它，第一条计划的安排应保持不变。
3. 点击「立即运行」，记下页面返回的任务标识。检查记录里会出现同一标识和「发现新版本 2」。手动运行后，计划的下次执行时间保持不变。
4. 为方便复验，把第一条计划改为上海时间两分钟后，关闭桌面窗口。等终端返回，在到点前运行下面的命令。可以先不打开浏览器。

```sh
node src/examples/plans/index.cjs
```

等到计划时间后再打开终端打印的本机地址。你应该能看到新增的检查记录和次日的执行时间。按 `Ctrl+C` 停服，重开桌面 App，核对任务标识和检查结果。

### 选择每周的执行日期 {#weekly}

在同一示例页将「计划类型」改成「每周」，选择周一和周三，把时刻设为 `06:00`，时区保留 `Asia/Shanghai`，点击「新建计划」。页面会按上海时间显示下一次检查，日期应是周一或周三，时刻应是早上 6 点。点击「修改」可以重新选择日期。

例如，上海时间周一早上 5 点 50 分设置计划，随后交给使用 UTC 时钟的独立 Server。第一次检查应在 UTC 时间周日 22 点进行。在下一次检查前切回桌面 App，仍会在上海时间周三早上 6 点检查，之后轮到下周一。

选用有夏令时的时区时，每日和每周计划都跟随当地时钟。假设时钟从 01:59 跳到 03:00，当天的 02:45 会顺延到 03:00。遇到时钟回拨，第一次到达指定时刻时就会触发。在两次之间重开资料目录，也不会再执行第二遍。

### 从指定起点按固定间隔检查 {#interval}

把「计划类型」改成「固定间隔」，在「起点（UTC）」中填入下一分钟的整分时间，把「间隔（秒）」设为 `600`。点击「新建计划」，核对下次执行时间与起点相同。等第一条检查记录出现后，点击「立即运行」。新的手动检查记录有自己的任务标识，计划的下次执行时间仍是起点后 10 分钟。

固定间隔按实际经过的时间计算。例如，从周一早上 6 点开始，每隔 `172800` 秒检查一次，在上海时区接下来会依次在周三、周五和周日早上 6 点检查。如果要在每次启动后重新计时，可以使用 [`every()`](../../extensions/tasks/api.md#every)。

### 停机后补最近一次或跳过 {#catch-up}

在检查更新示例里建两条固定间隔计划，给它们设置相同的起点和 `60` 秒间隔。在「错过执行时间时」中，第一条选择「补最近一次」，第二条选择「跳过」。记下下次时间，在到点前关闭两端。

等过了两个计划时刻，在下一次到点之前启动独立 Server。即使没有打开页面，第一条也会补一次最近的检查，第二条直接排到下一次。打开页面，检查记录中应只多出一条。两条计划的下次时间都沿用原来的起点。再次重启不会重复补跑。

每日和每周计划也可这样设置。比如在上海时间每天 9 点检查，停机三天后在上午 11 点由使用 UTC 的独立 Server 接管。默认只补当天上午 9 点的检查，下一次仍在上海时间次日上午 9 点。设备从休眠中唤醒也遵循相同规则。可以通过 [`lastScheduledAt` 和 `lastRunId`](../../extensions/tasks/api.md#plans) 核对补的是哪一次。

### 按计划时间排查漏发 {#plan-history}

假设上海时间 6 月 4 日上午 9 点没有收到提醒。先查看当时的安排，再用任务标识核对检查结果。在构建后的仓库根目录运行以下用例。它会用临时资料目录和可控时钟重现当天的情况。

```sh
node --test --test-name-pattern="上海每天九点停机三天" tests/plans.test.cjs
```

桌面 App 创建两条上海时间每天上午 9 点的计划。三天后，使用 UTC 时钟的独立 Server 在上海时间上午 11 点接管。查看输出中的 `caughtUp`。第一条计划的 `scheduledAt` 是 `1780534800000`（9 点），`acceptedAt` 是 `1780542000000`（11 点）。`status` 为 `catchUp`，用 `runId` 能在 `checks` 里找到同一条检查。第二条计划选择了跳过，没有对应任务。

要查询你自己的记录，打开[检查更新示例](#daily)的本机页面，在控制台运行以下代码。表中会列出当前计划，复制要排查的计划标识。

```js
async function query(operation, input) {
  const response = await fetch('/api/modules/tasks/' + operation, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (!response.ok) throw new Error(await response.text())
  return (await response.json()).data
}
console.table(await query('listPlans', null))
```

在同一个控制台继续执行以下代码。按提示粘贴标识并输入带时区偏移的时间。

```js
const id = prompt('计划标识')
const at = Date.parse(prompt('计划时刻', '2026-06-04T09:00:00+08:00'))
const result = await query('planHistory', { id, at })
console.log(result)
if (result.runId) {
  const task = await query('detail', { id: result.runId })
  console.table(task.attempts)
}
```

若当时按策略跳过，`status` 为 `skipped`、`reason` 为 `skip`，`runId` 为 `null`。如果计划是在示例时刻之后创建的，结果为 `unknown`，表示无法判断。换成计划创建后的实际到期时间再查。查询不会启动新的检查。

示例分别给 `listPlans`、`planHistory` 和 `detail` 授予了 `'local'` 权限。遇到 HTTP 403 时，检查产品入口是否为当前访问方式授权了对应操作。[查看全部状态和原因](../../extensions/tasks/api.md#plan-history)

### 合并等待中的日常检查与全量检查 {#merge}

沿用本页开头的 `journal` 模块，在 `product.cjs` 中替换 `const tasks` 的声明，保留原来的导出。下面的「同步」和「检查更新」共用一组。「同步」执行时提交两次检查，这样两次请求都能在检查开始前受理。

```js
const tasks = createTasksModule([
  {
    name: '同步',
    group: '版本',
    trigger(submit) { void submit().catch(console.error) },
    async run({ call }) {
      const name = '检查更新'
      const daily = await call('tasks', 'run', { name, input: '日常' })
      const full = await call('tasks', 'run', { name, input: '全量' })
      console.log(daily, full)
    },
  },
  {
    name: '检查更新',
    group: '版本',
    merge(waiting, incoming) {
      return waiting === '全量' || incoming === '全量' ? '全量' : '日常'
    },
    async run({ id, input, call }) {
      await call('journal', 'save', { trigger: id, text: input + '检查' })
    },
  },
])
```

运行 `node server.cjs`。终端应打印两个相同的任务标识。用[前面的查询](#查询运行记录)查看 `journal`，本次启动只新增一条「全量检查」，`trigger` 就是这个标识。删除 `merge` 方法再试，两次请求会各有一个标识，依次保存「日常检查」和「全量检查」。

执行计划也能设置 `input`。如果两条计划已经到期，手动检查又在同组任务等待期间提交，两条计划的 `lastRunId` 和手动运行返回的标识会相同。任务开始后到达的新请求另行排队。修改、暂停或删除计划不会取消已经受理的检查。

在构建后的仓库根目录运行以下用例，可用真实资料目录复验两端交接。

```sh
node --test tests/task-merge.test.cjs
```

查看「换端接管」输出。两条计划的 `A`、`B` 与手动请求 `C` 共用 `id`，运行中到达的 `D` 取得 `later`。声明安全重试时，接管端用 `id` 完成 `A、B、C`，次日计划与 `D` 合并到 `later`。未声明安全重试的用例先暂停一条计划并删除另一条，接管后 `id` 显示为 `unconfirmed`，只执行 `later` 对应的 `D`。

### 从备份恢复计划和历史 {#restore}

检查更新示例的启动脚本已注册 [Transfer](../../extensions/transfer/index.md)。用 `taskHistoryFields()` 标记任务和计划，用 `pushHistoryFields()` 标记提醒历史，再标记产品自己的检查记录、进度和更新事件。[核对可靠提醒与备份恢复](../update-reminders.md#restore)

先调用 `transfer.export`。接管原资料目录时，等待中的任务会继续，已开始的任务按产品的重试声明处理。换到空资料目录调用 `transfer.import`，用 `tasks.list` 核对旧标识。等待中的任务显示为 `skipped`，运行中的任务显示为 `unconfirmed`。历史检查结果仍能读到。已启用的计划从恢复后的下一个时刻开始，暂停的计划保持暂停。例如，恢复每日 9 点的计划时，从 8 点 59 分 59 秒整理到 9 点 00 分 05 秒，下次时间是次日 9 点，当天不补跑。

也可以直接在构建后的仓库根目录运行以下对照用例。它使用临时资料目录，在同一条时间线上分别验证原目录接管和整份恢复。

```sh
node --test tests/plan-restore.test.cjs
```

输出中的 `original` 应有四条已完成任务，包括接管后完成的工作和一次补跑。`restored` 应只有备份中的三条历史，分别为 `completed`、`skipped` 和 `unconfirmed`。恢复后再次重启仍没有新检查，到了次日上海时间 9 点才会出现一个新任务标识。

### 在自己的产品中接入

在共享产品入口调用 `createTasksModule()`，声明一次「检查更新」。这个任务只用执行计划和手动运行，无需提供 `trigger`。产品按操作名向本机入口开放计划管理和手动运行，保存检查结果的 `checks.save` 仅供后台调用。

::: details 展开示例的产品入口
<<< ../../../src/examples/plans/product.cjs{js}
:::

复制到自己的项目时，把 `../../packages/` 下的 `extension-contract`、`tasks`、`push` 和 `transfer` 换成对应的 `@rain-noyau` 包名，按产品需要替换更新检查逻辑。页面可通过[模块操作](../../extensions/tasks/api.md#plans)或 [HTTP 端点](../../extensions/tasks/http.md#plans)管理计划。

## 查看一次检查执行到了哪一步 {#progress}

按[准备示例](../notes.md#准备示例)构建仓库后，在仓库根目录运行以下命令。

```sh
node src/examples/plans/index.cjs
```

打开终端打印的本机地址，用默认范围点击「立即运行」。复制页面返回的任务标识。等「检查记录」出现结果后，在页面控制台执行以下代码，在弹窗里粘贴标识。

```js
async function detail(id) {
  const response = await fetch('/api/modules/tasks/detail', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id }),
  })
  if (!response.ok) throw new Error(await response.text())
  return (await response.json()).data
}
const check = await detail(prompt('任务标识'))
console.table(check.attempts)
console.log(check.attempts.at(-1)?.progress)
```

首次正常完成时，表中只有一行，`attempt` 为 `1`，`status` 为 `completed`。用仓库自带的版本文件检查正式版，最后的进度为 `{ stage: '已保存检查结果', completed: 1, result: '发现新版本 2' }`。停服后重新启动，再用同一个标识查询，仍能读到这次检查。

进度由[示例的产品入口](#在自己的产品中接入)报告。任务在读取版本前先调用 `await report({ stage: '读取版本', completed: 0 })`。检查完成时，先等待保存成功，再报告本次检查的版本数和结果。

```js
await call('checks', 'save', { runId: id, checkedAt: clock?.now() ?? Date.now(), result, releases })
await report({ stage: '已保存检查结果', completed: releases.length, result })
```

页面可查询详情是因为示例在 `managementAccess.tasks` 中设置了 `detail: 'local'`。如果只允许查看列表，直接请求详情会返回 HTTP 403。遇到 `unconfirmed` 时，按任务标识核对「检查记录」。即使任务中途抛错，已经保存的检查结果仍然有效。

## 取消检查并核对超时后的结果 {#cancel}

沿用本页开头的 `journal` 模块，把 `product.cjs` 中从 `const tasks` 开始的内容替换为以下代码。每次检查先保存一条记录。普通检查可以在等待下一步时中止。传入「收尾」时，用两秒钟模拟一项已经开始、必须等它完成的工作。

```js [product.cjs]
const { setTimeout: delay } = require('node:timers/promises')
const tasks = createTasksModule([{
  name: '检查',
  timeoutMs: 1500,
  async run({ id, input, signal, call, report }) {
    await call('journal', 'save', { text: '已检查第一项', trigger: id })
    await report({ stage: '已保存', completed: 1 })
    if (input === '收尾') await delay(2000)
    else await delay(5000, undefined, { signal })
  },
}])

module.exports = {
  page: join(__dirname, 'ui'),
  modules: [journal, tasks],
  managementAccess: { tasks: { run: 'local', cancel: 'local', detail: 'local' } },
}
```

重新运行 `node server.cjs`。在本机页面控制台执行下面的代码。第一次在进度保存后请求取消，第二次等待超时，第三次让任务在超时后完成收尾。

```js
async function task(operation, input) {
  const response = await fetch('/api/modules/tasks/' + operation, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (!response.ok) throw new Error(await response.text())
  return (await response.json()).data
}

async function checkStop(input) {
  const id = await task('run', { name: '检查', input })
  let requested = false
  while (true) {
    const { status, attempts } = await task('detail', { id })
    const current = attempts.at(-1)
    if (status !== 'pending' && status !== 'running') {
      return { id, status, request: current?.stopRequest?.reason, timedOutAt: current?.timedOutAt, durationMs: current?.durationMs }
    }
    if (input === '取消' && current?.progress && !requested) {
      requested = await task('cancel', { id })
    }
    await new Promise(resolve => setTimeout(resolve, 100))
  }
}
console.table([await checkStop('取消'), await checkStop('超时'), await checkStop('收尾')])
```

| 检查 | `request` | 最终 `status` |
| --- | --- | --- |
| 取消 | `cancel` | `stopped` |
| 超时 | `timeout` | `stopped` |
| 收尾 | `timeout` | `completed` |

第三次检查在约 1.5 秒时收到停止请求，约 2 秒后才完成。用[前面的查询](#查询运行记录)查看 `journal`，三个标识都有一条「已检查第一项」记录。如果在停止请求保存后强退，接管端会保留最后进度和请求原因，把任务结果记为 `unconfirmed`，即使声明了 `safeToRetry` 也不会自动重跑。

如果一段同步工作阻塞了事件循环，计时器可能来不及请求停止。要在本地复现，可以在上方 `run` 开头加上这段代码。它会阻塞整个运行端两秒，仅用于演示。

```js
if (input === '同步') {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000)
  return
}
```

重启后，在本机页面控制台运行 `await checkStop('同步')`。你会看到 `durationMs` 至少为 `2000`，`timedOutAt` 有值，`request` 为 `undefined`，最终状态为 `completed`。

## 让中断的任务安全重试

如果记录已保存，而进程在任务完成状态写入前退出，接管端默认会将该标识列为 `unconfirmed`。要让接管端自动重试没有停止请求的任务，先把本页开头的 `journal.operations.save` 改为按标识保存一次，再为任务声明 `safeToRetry: true`。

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

如果任务还会发送消息，请先确认重试时能避免重复发送。按任务标识只保存一次运行记录，仍可能在重试时再次调用推送渠道。遇到回执丢失时，先[核对发送记录](./push.md#push-result)。

### 核对业务结果后手动重试 {#retry}

沿用本页开头的 `Entry` 和 `journal`，将 `product.cjs` 中从 `const tasks =` 开始的部分替换为以下代码。这次模拟业务记录已经保存，任务在返回前抛错。

```js [product.cjs]
journal.operations.save = (draft, use) => {
  const entries = use(Entry)
  if (entries.count({ trigger: draft.trigger })) return false
  entries.create(draft)
  return true
}

const tasks = createTasksModule([{
  name: '记录检查',
  safeToRetry: true,
  async run({ id, input, call, report }) {
    const created = await call('journal', 'save', { text: input.text, trigger: id })
    await report({ stage: created ? '已保存' : '已核对原记录' })
    if (created && input.interrupt) throw new Error('保存后中断')
  },
}])

module.exports = {
  page: join(__dirname, 'ui'),
  modules: [journal, tasks],
  managementAccess: { tasks: { run: 'local', detail: 'local', retry: 'local' } },
}
```

重新运行 `node server.cjs`，在本机产品页控制台发起第一次检查。等待任务停止，再分别读回执行经过和业务记录。

```js
async function post(module, operation, input = null) {
  const response = await fetch('/api/modules/' + module + '/' + operation, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (!response.ok) throw new Error(await response.text())
  return (await response.json()).data
}

async function result(id) {
  while (true) {
    const detail = await post('tasks', 'detail', { id })
    if (!['pending', 'running'].includes(detail.status)) return detail
    await new Promise(resolve => setTimeout(resolve, 50))
  }
}

const name = '记录检查'
const id = await post('tasks', 'run', { name, input: { text: '甲', interrupt: true } })
const first = await result(id)
console.log(first.status, first.attempts[0].error)
console.table((await post('journal', 'list')).filter(row => row.trigger === id))
```

终端和控制台中会出现「保存后中断」。任务状态是 `unconfirmed`，业务表中已有一条「甲」。确认可以重试后，继续执行下面的代码。

```js
const attempt = first.attempts.at(-1).attempt
console.log(await post('tasks', 'retry', { id, attempt }))
console.table((await result(id)).attempts)
const nextId = await post('tasks', 'run', { name, input: { text: '乙' } })
console.log(nextId !== id, (await result(nextId)).status)
console.table((await post('journal', 'list')).filter(row => [id, nextId].includes(row.trigger)))
```

重试返回 `true`，原标识下有两次执行。第一次为 `unconfirmed`，第二次为 `completed`，进度为「已核对原记录」。新触发返回另一个标识，最终表中「甲」和「乙」各有一条。若重试返回 `false`，请重新查询详情，核对最近一次执行。[查看重试条件](../../extensions/tasks/api.md#tasks-retry)

[任务方法与状态](../../extensions/tasks/api.md) · [HTTP 端点](../../extensions/tasks/http.md)


## 创建、启用和修改计划 {#requests}

在使用构建工具的项目中，可以用客户端创建每日计划并立即手动运行一次。输出分别为计划标识、下一次执行时间和手动运行的任务标识。

```js
import { callOperation } from '@rain-noyau/extension-contract/client'

const { data: plan } = await callOperation('tasks', 'createPlan', {
  name: '检查更新', kind: 'daily', time: '09:00', timeZone: 'Asia/Shanghai',
})
const { data: runId } = await callOperation('tasks', 'run', { name: plan.name })
console.log(plan.id, plan.nextAt, runId)
```

在[检查更新示例](#daily)的本机页面控制台执行以下代码。先新建一条暂停的计划，再用返回的计划标识启用它。两次输出的 `id` 应相同，`nextAt` 从 `null` 变成未来的毫秒时间戳。

```js
async function task(operation, input) {
  const response = await fetch('/api/modules/tasks/' + operation, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  })
  if (!response.ok) throw new Error(await response.text())
  return (await response.json()).data
}

const paused = await task('createPlan', {
  name: '检查更新', kind: 'daily', time: '09:00', timeZone: 'Asia/Shanghai',
  catchUp: 'skip', enabled: false,
})
console.log(paused)
console.log(await task('enablePlan', { id: paused.id }))
```

继续调用上面的 `task()`。先创建每周一、三上海时间早上 6 点的计划，再把它改为从一分钟后开始，每隔十分钟检查一次。创建结果包含 `weekdays: [1, 3]`。修改后计划标识保持不变，`nextAt` 等于 `startAt`。页面用秒填写间隔，HTTP 请求使用毫秒。

```js
const weekly = await task('createPlan', {
  name: '检查更新', kind: 'weekly', weekdays: [1, 3],
  time: '06:00', timeZone: 'Asia/Shanghai',
})
console.log(weekly)
const startAt = Date.now() + 60_000
const fixed = await task('updatePlan', {
  id: weekly.id, kind: 'interval', startAt, intervalMs: 600_000,
})
console.log(fixed.id === weekly.id, fixed.nextAt === startAt)
```
