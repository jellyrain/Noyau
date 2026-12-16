# Tasks 方法与模块操作

## createTasksModule()

```ts
function createTasksModule(
  tasks: readonly TaskDefinition[],
  options?: { clock?: TaskClock },
): ProductModule

interface TaskClock {
  now(): number
  schedule(at: number, wake: () => void): () => void
}

interface TaskDefinition {
  name: string
  group?: string | ((input: Json) => string)
  merge?(waiting: Json, incoming: Json): Json | undefined
  safeToRetry?: boolean
  trigger?: TaskTrigger
  run(context: TaskContext): void | Promise<void>
}

type TaskTrigger = (submit: () => Promise<string>, signal: AbortSignal) => void

interface TaskContext {
  readonly id: string
  readonly input: Json
  readonly signal: AbortSignal
  call(module: string, operation: string, input?: Json): Promise<Json | void>
}
```

从 `@rain-noyau/tasks` 导入。返回模块标识为 `tasks` 的产品模块，将它加入 `ProductEntry.modules` 即可注册。每个任务使用唯一、非空的 `name`，两端须使用相同的名称才能交接待执行记录。

- 只使用执行计划或手动运行时，可以省略 `trigger`。提供 `trigger` 时，宿主在持有目录且就绪后调用一次，用于同步订阅触发条件。条件满足时调用 `submit()`，返回的 Promise 在待执行记录提交后兑现，值为此次触发的任务标识。自定义触发器应在 `signal` 中止时取消订阅。退出后提交新触发会被拒绝。
- `run` 接收已持久保存的 `id` 和最终受理的请求内容 `input`。未指定内容时，`input` 为 `null`。用 `call()` 调用产品入口已注册的模块操作，默认输入为 `null`，返回操作结果。任务应等待它发起的业务操作完成。函数正常返回后，框架提交该标识的完成记录。
- `safeToRetry` 默认为 `false`。设为 `true` 表示产品能用原标识重复调用 `run`，且业务结果正确。产品可把标识和副作用一起保存，也可以按标识保存进度，重试时从下一项继续。
- 收到退出信号时，长任务应收尾并结束访问。业务尚未完成时可以调用 `signal.throwIfAborted()` 报告中断。在途写入可以提交，退出后发起的新业务调用会被拒绝。目录在任务收尾、在途操作完成且资料文件关闭后释放。

默认使用系统时钟。测试执行计划时可传入 `options.clock`。`now()` 返回自 Unix 纪元起的毫秒数。`schedule(at, wake)` 在绝对时刻 `at` 到达时唤醒调度器一次，返回取消本次唤醒的函数。如果安排时已经到点，应尽快调用 `wake()`。时钟前进跨过到期时刻时，也应唤醒调度器。此选项只控制执行计划，`every()` 继续使用运行端的定时器。

### 分组和合并 {#merge}

`group` 可以是非空字符串，或接收请求内容并返回非空字符串的同步函数。同组任务按受理顺序串行执行，任务名称不同也可以共用一组。未指定分组的任务共用默认组。不同组可以同时执行。

同名、同组的请求可以声明 `merge`。两端应使用相同的分组和合并规则。两个函数都在受理请求时同步计算结果，请避免在其中产生外部影响。

- `waiting` 是等待任务的当前内容，`incoming` 是新请求的内容。按受理顺序逐一检查尚未开始的任务。
- 返回 JSON 值（包括 `null`）时，以返回值替换等待内容，并返回该任务的原标识。合并结果必须仍属于原组。返回 `undefined` 时继续检查下一个候选。都不匹配时，新建一个任务。
- 已经开始的任务不参与合并，即使它在接管端等待安全重试。重试沿用原标识和开始时的内容。
- 不声明 `merge` 时，每次触发都有独立的标识。`every()` 和自定义触发器的 `submit()` 使用 `null` 作为请求内容。

[试用两条计划和一次手动检查的合并示例](./index.md#merge)

## 执行计划 {#plans}

从 `@rain-noyau/extension-contract/client` 导入 `callOperation`。下面各操作都属于管理操作，默认仅供后台调用。要在页面上使用，请在产品入口的 `managementAccess.tasks` 中[逐项授权](./index.md#daily)。

```ts
type Daily = { kind: 'daily', time: string, timeZone: string }
type Weekly = { kind: 'weekly', time: string, timeZone: string, weekdays: number[] }
type Interval = { kind: 'interval', startAt: number, intervalMs: number }
type CatchUp = 'latest' | 'skip'
type Schedule = (Daily | Weekly | Interval) & { catchUp?: CatchUp, input?: Json }
type Plan = Schedule & {
  id: string
  name: string
  enabled: boolean
  catchUp: CatchUp
  nextAt: number | null
  lastRunId: string | null
  lastScheduledAt: number | null
}
```

- `time` 使用 24 小时制的 `HH:mm`，`timeZone` 是所选时区，例如 `Asia/Shanghai`。两端按此时区计算每日和每周计划。时钟跳过指定时刻时，顺延到首个有效时刻。指定时刻重复时，只在第一次触发。
- `weekdays` 指定每周的执行日期。使用从 `1`（周一）到 `7`（周日）的整数，至少选择一天，不能重复。
- `startAt` 是固定间隔的起点，使用 Unix 毫秒时间戳。`intervalMs` 是正整数毫秒数，须为安全整数。起点、起点加一次间隔和下次执行时间都须在 JavaScript `Date` 的有效范围内。起点在未来时，首次触发就是起点。起点已到或已过时，按起点加整数倍间隔安排下一次。
- `id` 标识这条计划，`name` 是已注册的任务名称。同名任务可以有多条计划。
- `input` 是每次触发时提交的 JSON 内容。新建时省略表示无内容，修改时省略保留原值，传 `null` 清空。没有内容时，计划响应省略此字段。合并不会改变计划本身的内容。
- `catchUp` 决定如何处理启动、接管或唤醒时已过期且尚未受理的触发。`latest` 补最近一次，`skip` 全部跳过。新建时省略取 `latest`，修改时省略保留原值。
- `nextAt` 是下一次触发的 Unix 毫秒时间戳。暂停后为 `null`。
- `lastRunId` 是这条计划最近一次已受理的任务标识，从未触发时为 `null`。用它查询 [tasks.list](#tasks-list) 核对执行结果。
- `lastScheduledAt` 是 `lastRunId` 对应的计划时间，使用 Unix 毫秒时间戳，从未触发时为 `null`。例如，停机三天后在上海时间 11 点补跑当天 9 点的检查，此字段对应当天的 9 点。跳过和手动运行都不改动这两个字段。

| 操作 | 输入 | 成功时返回的 `data` |
| --- | --- | --- |
| `tasks.listPlans` | `null` | 全部计划 `Plan[]` |
| `tasks.createPlan` | `Schedule & { name: string, enabled?: boolean }` | 新建的 `Plan`，默认启用 |
| `tasks.updatePlan` | `Schedule & { id: string }` | 修改后的 `Plan`，可以更换计划类型，保留原任务和启用状态 |
| `tasks.pausePlan` | `{ id: string }` | 已暂停的 `Plan` |
| `tasks.enablePlan` | `{ id: string }` | 已启用的 `Plan` |
| `tasks.deletePlan` | `{ id: string }` | `true` |
| `tasks.run` | `{ name: string, input?: Json }` | 返回任务标识 `string`，合并时返回等待任务的原标识 |

```js
import { callOperation } from '@rain-noyau/extension-contract/client'

const { data: plan } = await callOperation('tasks', 'createPlan', {
  name: '检查更新', kind: 'daily', time: '09:00', timeZone: 'Asia/Shanghai',
})
const { data: runId } = await callOperation('tasks', 'run', { name: plan.name })
console.log(plan.id, plan.nextAt, runId)
```

调用 `updatePlan` 时，传入新类型需要的全部排期字段。新建、修改和重新启用都从未来的时刻开始。对已启用的计划再次调用 `enablePlan` 会保留原定时刻。手动运行不推进任何计划。多条计划并入同一任务时，各计划的 `lastRunId` 相同，分别保存自己的 `lastScheduledAt`。修改、暂停或删除计划后，已经受理的工作继续使用原任务标识。

恰好到点时，两种补跑方式都会触发这一次。已安排定时器的运行端若晚到不足一秒，且还没有跨到下一次计划时间，仍按时受理。重启接管没有这段容差。受理和推进计划一起保存，再次启动不重复受理。

## taskHistoryFields() {#task-history-fields}

```ts
function taskHistoryFields(
  tags: readonly string[],
): Record<'tasks:plan' | 'tasks:run' | 'tasks:request', Record<string, readonly string[]>>
```

从 `@rain-noyau/tasks` 导入。传入一组导出标记，返回可展开到 [Transfer 的 `fields`](../transfer/api.md#create-transfer-module) 中的字段声明。命中任一标记时，一并导出计划设置与输入、最近已受理的任务标识和计划时间，以及任务历史、请求内容和分组。请在请求内容里使用凭据引用，避免存放密钥。检查结果等业务数据由产品另外标记。

导入空目录和整份替换都按恢复时刻重新计算 `nextAt`，只保留严格晚于恢复时刻的安排。暂停的计划仍暂停。导入的 `pending` 变为 `skipped`，`running` 变为 `unconfirmed`，其他历史状态保留。即使声明了 `safeToRetry`，也不会自动执行导入的旧任务。[对照原目录接管和备份恢复](./index.md#restore)

## every() {#every}

```ts
function every(milliseconds: number): TaskTrigger
```

返回按间隔触发的条件。`milliseconds` 是 1 到 2,147,483,647 之间的整数，超出范围会抛出 `RangeError`。首次触发在当前端就绪后经过一个完整间隔发生，此后每个间隔触发一次，默认每次产生一个新标识。接管后重新开始计时。

## tasks.list {#tasks-list}

```ts
callOperation('tasks', 'list', null)
// Promise<{ data: { id: string, name: string, status: string }[], version: string }>
```

从 `@rain-noyau/extension-contract/client` 导入 `callOperation`。操作接受 `null`，返回当前资料目录的触发记录。按 `id` 核对一次触发，按 `name` 找到相应的任务声明。

| 状态 | 含义 |
| --- | --- |
| `pending` | 触发已保存，等待运行。接管端登记同名任务后用原标识执行。 |
| `running` | 已领取此次触发，尚未写入完成记录。 |
| `completed` | 产品函数成功结束，框架已保存完成记录。 |
| `skipped` | 从备份恢复的等待任务已跳过，保留原标识供核对。 |
| `unconfirmed` | 任务结果待确认。产品可按标识核对已经保存的业务资料。 |

任务在宿主正常运行期间抛错时，框架将该标识记为 `unconfirmed`。如果宿主已发出退出信号，任务抛错（例如调用 `signal.throwIfAborted()`）会保留 `running`，留给接管端处理。

接管端启动调度时，`pending` 进入执行队列。对于遗留的 `running`，只有同名任务声明了 `safeToRetry: true` 才会用原标识重新执行，其余记录转为 `unconfirmed`。接管时跳过 `completed`、`skipped` 和 `unconfirmed` 的记录。

## 在任务中确认保存结果

`await call(...)` 成功时，只确认这次调用提交的修改。页面和任务修改同一字段时，按框架受理顺序，以最后一次成功提交的值为准。保存因空间不足失败时，`call` 抛出从 `@rain-noyau/extension-contract/client` 导出的 `OperationError`，其 `rejected` 为 `true`，`status` 为 `507`。本次调用的所有修改都已撤销。

回执丢失时，先将该次保存视为「保存结果待确认」，恢复后调用产品的读取操作核对已提交的值。任务函数成功返回且 `tasks.list` 能读到 `completed` 时，才确认整次任务已完成。

[从两个运行端核对结果](./index.md) · [HTTP 端点](./http.md)
