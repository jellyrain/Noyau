# 定时检查更新并提醒

用「检查更新」示例安排一次每日检查，查看发现的新版本，再核对两个目标各自的收件记录。示例从 `src/examples/plans/release.json` 读取正式版 2 和预览版 3，假设本机安装的是版本 1。两个收件箱都在本机模拟，无需登录 QQ 或连接外部更新源。

## 查看第一次检查的结果

先按[准备示例](./notes.md#准备示例)构建仓库，在仓库根目录运行桌面 App。

```sh
pnpm --filter @noyau-example/desktop exec electron ../plans/index.cjs
```

1. 在「计划检查范围」中选择「正式版」，保留每天上海时间 09:00，点击「新建计划」。检查下一次执行时间。
2. 将「手动检查范围」改为「全部版本」，点击「立即运行」。记下页面显示的任务标识。
3. 首次使用空资料目录时，「更新事件」应有正式版 2、预览版 3 两条记录，任务标识相同。「提醒记录」应有四条，开发组和测试组各收到两条。用提醒编号对照终端里「本机收件箱」打印的目标和消息。
4. 等检查状态变成「已完成」，再次运行全部版本检查。「检查记录」会多出一行，页首的检查进度改用新标识。更新事件仍指向首次发现的任务，终端不会再打印这四条消息。

关闭桌面窗口，等进程退出后在仓库根目录运行独立 Server。两端共用 `dist/plans`，同一时刻只启动一端。

```sh
node src/examples/plans/index.cjs
```

可以先不打开浏览器。到达计划时间后再打开终端打印的本机地址，核对「上次触发」与「检查记录」的任务标识。当天的正式版检查只推进正式版进度。按 `Ctrl+C` 停服后，桌面 App 可以接着检查。

## 决定哪些请求可以合并

示例把所有版本检查放在同一组，按受理顺序执行。只有还在等待的请求能合并。两次正式版检查合并后只查正式版，正式版与预览版合并后检查全部版本。全量检查已经包含两种版本。合并后的两条计划都记录自己的触发时间和同一个任务标识。

如果你需要单独保留每次触发，选择「正式版（单独运行）」。这个选项也适用于原来没有指定 `input` 的计划。任务开始后再点击「立即运行」，新请求会排在后面。

## 核对提醒

一次保存同时写入检查记录、每种版本的进度、新发现的版本和对应的待发消息。示例用任务标识识别同一次检查，通过 `insertIgnore` 按版本类型和版本号判断是否首次发现。只有新建事件时才调用 [registerPush()](../extensions/push/api.md#register-push)。例如，正式版 2 的推送去重键是 `正式版/2`，两个目标分别有自己的提醒编号。

「已完成」说明检查结束。「已接受」表示渠道返回了回执。若看到「发送结果待确认」，先用编号在收件端查找消息。这个模拟渠道没声明按编号去重，所以接管端不会自动重发结果待确认的提醒。[可靠推送的重试条件](../extensions/push/api.md#retry)

## 同时订阅任务进度和推送状态 {#subscribe}

在使用前端构建工具的产品中，把下面的代码放入页面入口。示例沿用本页的「检查更新」任务和 `inbox` 渠道。产品入口已允许本机页面调用 `tasks.run`、`tasks.detail` 和 `push.list`。只需要查看两个列表时，可以省略运行任务和订阅详情的代码。

```js
import { callOperation, watchOperation } from '@rain-noyau/extension-contract/client'

const page = new AbortController()
async function show(module, operation, signal, input) {
  try {
    for await (const data of watchOperation(module, operation, signal, input)) {
      console.log(module, operation, data)
    }
  } catch (error) {
    console.error(module, operation, error.status === 403 ? '请检查访问权限' : error.message)
  }
}

void show('tasks', 'list', page.signal)
void show('push', 'list', page.signal, { channel: 'inbox' })

let selected
function followTask(id) {
  selected?.abort()
  selected = new AbortController()
  void show('tasks', 'detail', selected.signal, { id })
}

const { data: id } = await callOperation('tasks', 'run', { name: '检查更新', input: '全量' })
followTask(id)
window.addEventListener('pagehide', () => {
  selected?.abort()
  page.abort()
}, { once: true })
```

打开本机页面，两个列表先显示当前记录，随后自动更新。用任务标识查看 `detail` 的最后一次执行，检查结束时应能看到 `status: 'completed'` 和 `attempts.at(-1).progress.stage` 为「已保存检查结果」。首次发现新版本时，`push.list` 会显示对应提醒和渠道回执。任务很快结束时，首次读到的详情可能已经是完成状态。

切换任务时再调用一次 `followTask(id)`。旧订阅会停止，迟到的响应不会覆盖新任务。离开页面时用 `abort()` 停止订阅，后台检查和发送仍会继续。

让浏览器暂时离线，等另一项检查完成后恢复连接。页面会直接读到最新状态。要核对离线期间的拒收和重试，用消息编号另查[逐次投递结果](#trace)，这需要 `push.detail` 权限。仅查看最新结果无需这项权限。

也可以按[准备示例](./notes.md#准备示例)构建仓库，在仓库根目录运行以下测试。测试在临时资料目录启动独立 Server，用 Chrome 打开同一个页面并模拟断网。

```sh
node --test tests/subscriptions.test.cjs
```

断网前已检查 10 项，离线期间进度依次变为 20 和 30，收件箱对第 7 集提醒先返回「稍后再试」，随后按同一编号受理。测试分别模拟自动重试和获准的本机入口手动重试。重连后，任务列表、详情和推送列表都应与重新查询一致。详情保留最后进度 30，投递历史中能查到两次尝试。

[watchOperation() 参数和返回值](../api/client.md#watch-operation) · [直接使用 HTTP 订阅](../api/http/modules.md#observe)

## 接管和恢复旧备份 {#restore}

接管原资料目录会继续处理已受理任务、补跑计划和投递待发消息。示例允许安全重试，已经保存过的任务标识再次执行时会跳过保存。恢复备份时保留检查记录、更新事件、进度和发送历史。备份里的待发消息改为「已跳过」，计划从恢复后的下一次开始。

### 在页面预览并确认

请在可替换的示例资料上试用。即使备份只包含检查历史，确认操作也会移除当前目录中的所有资料。

1. 等到检查和发送完成，在「备份与恢复」中点击「导出备份」。示例会覆盖 `dist/plans-backup.jsonl`。填写口令可加密整包，后续预览时要重新输入。
2. 点击「预览恢复」。桌面 App 请选择刚才的文件，独立 Server 直接读取指定的文件。核对要恢复和移除的记录、附件、凭据状态及不会重放的任务和提醒。点击「取消恢复」，原计划继续运行。
3. 再次预览，新增一条计划后点击「确认整份替换」。页面提示目标资料已变化，新增计划仍在。若替换了备份文件，同样需要重新预览。
4. 重新预览，确认移除范围包括新增计划后再点击「确认整份替换」。页面显示恢复的记录数，新增计划消失，原计划从下一次开始。

### 对照接管和恢复

在构建后的仓库根目录运行以下测试。测试在临时目录中进行，不会替换示例的资料。它会启动桌面 App、独立 Server 和本机 Chrome，用可控时钟推进日期。

```sh
node --test tests/update-reminders.test.cjs
```

查看「原目录接管」与「整份恢复」两段输出。原目录停机一周后只补最近一次检查，两条待发提醒沿用原编号送达。预览同一份备份会看到两条不再重发的提醒。确认整份替换后，旧提醒的 `attempts` 仍是 0。到次日上海时间 09:00 发现正式版 4 后，才会为两个目标各送一条新提醒。

## 示例方法 {#api}

```js
const { createPlansProduct } = require('./src/examples/plans/product.cjs')
const product = createPlansProduct(undefined, { backupFile: 'dist/plans-backup.jsonl' })
```

`createPlansProduct(clock?, options?)` 返回供桌面 App 和独立 Server 共用的产品入口。示例启动脚本已设置上面的备份路径。

| 参数 | 用途 |
| --- | --- |
| `clock` | 可选的 [TaskClock](../extensions/tasks/api.md)，省略时使用系统时钟 |
| `options.readRelease(input, signal)` | 可选的更新源函数，接收检查范围与中止信号，返回 `{ latest: number, preview: number }` 或相应的 Promise。默认读取本地文件 |
| `options.channel` | 可选的 [PushChannel](../extensions/push/api.md)，默认使用本机模拟收件箱 `inbox` |
| `options.backupFile` | 可选的备份文件路径。提供后注册 Transfer 并启用确认流程，导出标记为「检查历史」 |

## 示例 HTTP 端点 {#http}

在示例本机页面的控制台执行下面的代码。查询不会触发检查或发送。

```js
async function query(path, input = null) {
  const response = await fetch('/api/modules/' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  })
  if (!response.ok) throw new Error(await response.text())
  return (await response.json()).data
}
console.table(await query('checks/list'))
const { progress, events } = await query('checks/updates')
console.table(progress)
console.table(events)
console.table(await query('push/list', { target: '开发组' }))
```

各端点均使用 `POST` 和 JSON 正文。成功时响应中的 `data` 如下。两种版本分别用 `track` 表示「正式版」或「预览版」，`version` 表示版本号，`runId` 表示任务标识。

| 路径 | 正文 | 返回值 |
| --- | --- | --- |
| `/api/modules/checks/list` | `null` | 按检查时间倒序的 `{ $ref, runId, checkedAt, result }[]`，时间为毫秒时间戳 |
| `/api/modules/checks/updates` | `null` | `{ progress, events, backup? }`，提供备份路径时 `backup` 为 `true`。前两项都是 `{ $ref, track, version, runId }[]`。前者按类型保留最近的检查，后者记录首次发现 |
| `/api/modules/tasks/run` | `{"name":"检查更新","input":"全量"}` | 新受理或已合并的任务标识 |
| `/api/modules/push/list` | `null` 或 `{"target":"开发组"}` | 可见发送记录，含目标、提醒编号、去重键、尝试次数和结果 |
| `/api/modules/transfer/export` | `null` 或 `{ passphrase: string }` | 写入指定备份文件的记录数，同名文件会被替换 |
| `/api/modules/transfer/preview` | `null` 或 `{ passphrase: string }` | [预览结果](../extensions/transfer/api.md#preview)，取消选包时为 `null` |
| `/api/modules/transfer/cancelImport` | `{ token: string }` | `null`，取消对应预览 |
| `/api/modules/transfer/import` | `{ token: string, passphrase?: string }` | 核对通过后整份恢复的对象数 |

创建、修改计划和手动运行时，`input` 可选 `"日常"`（正式版）、`"预览"`（预览版）、`"全量"`（全部版本）或 `null`（单独检查正式版）。保存检查结果的 `checks.save` 仅供后台调用。[计划管理](../extensions/tasks/http.md#plans) · [发送记录](../extensions/push/http.md) · [备份导入](../extensions/transfer/http.md#import)

## 从计划查回执，从消息查来源 {#trace}

假设用户没收到早上 9 点的提醒。先查当天的计划是否受理，再查这次检查登记了哪些消息。打开示例的本机页面，在控制台定义[上面的 `query` 函数](#http)。以下代码选取最近受理过的一条计划，显示它上次受理的检查和每条消息的投递经过。

```js
const plans = await query('tasks/listPlans')
const plan = plans.find(item => item.lastRunId)
if (plan) {
  const history = await query('tasks/planHistory', {
    id: plan.id, at: plan.lastScheduledAt,
  })
  console.log(history)
  if (history.runId) {
    const task = await query('tasks/detail', { id: history.runId })
    console.table(task.attempts)
    const ids = await query('push/messagesForTask', { runId: task.id })
    for (const id of ids) {
      const { record, attempts } = await query('push/detail', { id })
      console.log(id, record.target, record.result)
      console.table(attempts)
    }
  }
} else {
  console.log('请等计划第一次受理后再查')
}
```

要查指定日期，把 `at` 换成当时的计划时间，例如 `Date.parse('2026-06-04T09:00:00+08:00')`。没有 `runId` 时先看[计划的处理原因](../extensions/tasks/api.md#plan-history)。检查已完成但没有消息时，请核对业务结果。示例再次发现相同版本时不会登记新消息。老资料也可能没有保留关联。

如果手里只有消息编号，可以从另一端接管原目录后反查。重新定义 `query`，再运行下面的代码。示例选取一条可靠推送，也可以将 `message.id` 换成要查的编号。

```js
const message = (await query('push/list')).find(item => item.dedupKey)
if (message) {
  const runId = await query('push/sourceTask', { id: message.id })
  if (runId) {
    console.log(await query('tasks/detail', { id: runId }))
    const sources = await query('tasks/sourcePlans', { id: runId })
    console.table(sources)
    for (const source of sources) console.log(await query('tasks/planHistory', source))
  } else {
    console.log('没有记录首次登记任务')
  }
} else {
  console.log('还没有可核对的可靠推送')
}
```

首次检查由「立即运行」触发时，能查到任务，来源计划数组为空。由两条计划合并时，数组中会有两个计划标识和各自的原计划时间。重复登记仍指向最初的任务。查询不会重新执行检查或发送消息，也无需访问原机日志。

示例在 `managementAccess` 中为以下操作逐项设置了 `'local'`，允许桌面 App 和独立 Server 本机页面查询。产品可以按需只开放其中几项。管理操作省略授权时仅供后台使用，页面遇到 HTTP 403 时请核对具体操作的权限。

| 要查看的内容 | 需要的操作 |
| --- | --- |
| 示例的计划列表、消息列表 | `tasks.listPlans`、`push.list` |
| 计划受理情况、任务进度 | `tasks.planHistory`、`tasks.detail` |
| 任务登记的消息编号、逐次回执 | `push.messagesForTask`、`push.detail` |
| 首次登记任务、来源计划及其时间 | `push.sourceTask`、`tasks.sourcePlans` |

要复验两条计划合并后漏发一条消息的情况，在构建后的仓库根目录运行以下测试。它使用独立的临时资料目录和模拟收件箱。

```sh
node --test tests/push-sources.test.cjs
```

两次双向交接测试中，每次都应看到三个目标、四次请求。测试组直接受理，开发组第一次返回「渠道繁忙」，第二次以同一编号受理，产品组明确拒收。原机日志轮转后，接管端仍能核对进度和四次结果。

## 一次双端复验 {#verified}

2026 年 12 月 16 日在 Windows 上运行源码示例。将时钟从上海时间 6 月 1 日 08:30 推到 6 月 4 日 11:00，09:00 和 10:00 的两条计划各补最近一次。手动预览检查并入这两条日常检查，最终共用一次全量检查。等待、保存前、保存后、收件箱离线和收件后尚未返回回执时依次强退，每次都换另一端接管。

| 起始端 | 两条计划记录的任务标识 | 已收件但待确认的提醒编号 |
| --- | --- | --- |
| 桌面 App | `tasks:run/9801d6e2-8bf4-452e-8eb3-933ee67c60c1` | `push:reminder/1f0beecc-d4df-4cd4-92b6-5597a5b98d72` |
| 独立 Server | `tasks:run/8552ddab-ee32-465d-ad5f-1c38410cbd6b` | `push:reminder/587dc1c4-ec61-4657-8a23-d416ab50ed04` |

两次接管均读回正式版 2 和预览版 3。合并任务从 `pending` 进入 `running`，最后为 `completed`，两条计划都排到了 6 月 5 日。每轮实收四条，每个编号只出现一次。三条记录为 `accepted`，上表中的一条为 `unconfirmed`。再次运行测试时标识会变化。

### 复验恢复中的变化

在仓库根目录运行下面的测试，使用独立的临时资料目录。

```sh
node --test tests/restore-preview.test.cjs tests/attachment-transfer.test.cjs tests/credential-transfer.test.cjs tests/update-reminders.test.cjs
```

本次在 Windows 上复验时，Server 正在保存一条记录和一份渠道回执。确认后，新写入收到 HTTP 503。在途记录和回执都保存完毕，原确认收到 409，重新打开页面仍可查看两项结果。改动未选模型、修改其他文件或换成另一份有效导出包，也都需要重新预览。取消或口令错误后，测试收件端仍认出原授权。

只选「公开」标记时，预览列出两条笔记、一份原件，以及将移除的一条旧笔记、一份旧原件和一个文件。Server 在整理记录时强退，桌面 App 接管后读到旧笔记和 PNG。在移除旧资料时强退，接管后读到两条公开笔记和共用的 GIF。草稿没有进入导出包。
