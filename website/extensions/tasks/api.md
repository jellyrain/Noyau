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
  timeoutMs?: number
  trigger?: TaskTrigger
  run(context: TaskContext): void | Promise<void>
}

type TaskTrigger = (submit: () => Promise<string>, signal: AbortSignal) => void

type TaskProgress = { stage: string, [field: string]: Json }

interface TaskContext {
  readonly id: string
  readonly input: Json
  readonly signal: AbortSignal
  call(module: string, operation: string, input?: Json): Promise<Json | void>
  report(progress: TaskProgress): Promise<void>
}
```

从 `@rain-noyau/tasks` 导入。返回模块标识为 `tasks` 的产品模块，将它加入 `ProductEntry.modules` 即可注册。每个任务使用唯一、非空的 `name`，两端须使用相同的名称才能交接待执行记录。

- 只使用执行计划或手动运行时，可以省略 `trigger`。提供 `trigger` 时，宿主在持有目录且就绪后调用一次，用于同步订阅触发条件。条件满足时调用 `submit()`，返回的 Promise 在待执行记录提交后兑现，值为此次触发的任务标识。自定义触发器应在 `signal` 中止时取消订阅。退出后提交新触发会被拒绝。
- `run` 接收已持久保存的 `id` 和最终受理的请求内容 `input`。未指定内容时，`input` 为 `null`。用 `call()` 调用产品入口已注册的模块操作，默认输入为 `null`，返回操作结果。任务应等待它发起的业务操作完成。函数正常返回后，框架提交该标识的完成记录。
- `safeToRetry` 默认为 `false`。设为 `true` 表示产品能用原标识重复调用 `run`，且业务结果正确。接管时的自动重试和 [tasks.retry](#tasks-retry) 都需要这项声明。产品可把标识和副作用一起保存，也可以按标识保存进度，重试时从下一项继续。
- `timeoutMs` 为正的安全整数毫秒数，省略时不限时。无效值会抛出 `RangeError`。每次执行从 `startedAt` 开始计时，不含等待时间。计时器触发时，若任务仍在运行，会记录[停止请求](#tasks-cancel)，通过 `signal` 通知任务。同步代码阻塞计时器时，任务结束后仍会核对本次时限，已经超时就记录到期时间。
- 收到取消、超时或宿主退出信号时，长任务应收尾并结束访问。业务尚未完成时可以调用 `signal.throwIfAborted()` 报告中断。宿主退出时，在途写入可以提交，新业务调用会被拒绝。目录在任务收尾、在途操作完成且资料文件关闭后释放。

默认使用系统时钟。测试执行计划和任务起止时间时可传入 `options.clock`。`now()` 返回自 Unix 纪元起的毫秒数。`schedule(at, wake)` 在绝对时刻 `at` 到达时唤醒调度器一次，返回取消本次唤醒的函数。如果安排时已经到点，应尽快调用 `wake()`。时钟前进跨过到期时刻时，也应唤醒调度器。`every()` 继续使用运行端的定时器。

### report() {#report}

`await report({ stage: '已检查', completed: 30, total: 100 })` 保存调用时的进度。`stage` 是非空的业务阶段描述，其他字段由产品定义，值须为 JSON。保存成功后 Promise 兑现，不返回数据。每次报告会替换本次执行的整个进度对象。阶段无效、内容无法保存或本次执行已结束时，Promise 会拒绝。

进度报告与业务操作分别保存。要报告「已保存」，先等待业务调用成功，再调用 `report()`。进度和异常消息会随资料保留，并对获准查看详情的调用者可见，请避免写入凭据或其他敏感内容。

### 分组和合并 {#merge}

`group` 可以是非空字符串，或接收请求内容并返回非空字符串的同步函数。同组任务按受理顺序串行执行，任务名称不同也可以共用一组。未指定分组的任务共用默认组。不同组可以同时执行。

同名、同组的请求可以声明 `merge`。两端应使用相同的分组和合并规则。两个函数都在受理请求时同步计算结果，请避免在其中产生外部影响。

- `waiting` 是等待任务的当前内容，`incoming` 是新请求的内容。按受理顺序逐一检查尚未开始的任务。
- 返回 JSON 值（包括 `null`）时，以返回值替换等待内容，并返回该任务的原标识。合并结果必须仍属于原组。返回 `undefined` 时继续检查下一个候选。都不匹配时，新建一个任务。
- 已经开始的任务不参与合并，即使它在接管端等待安全重试。重试沿用原标识和开始时的内容。
- 不声明 `merge` 时，每次触发都有独立的标识。`every()` 和自定义触发器的 `submit()` 使用 `null` 作为请求内容。

[试用两条计划和一次手动检查的合并示例](../../examples/extensions/tasks.md#merge)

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

- `time` 使用 24 小时制的 `HH:mm`，`timeZone` 是所选时区。两端按此时区计算每日和每周计划。时钟跳过指定时刻时，顺延到首个有效时刻。指定时刻重复时，只在第一次触发。
- `weekdays` 指定每周的执行日期。使用从 `1`（周一）到 `7`（周日）的整数，至少选择一天，不能重复。
- `startAt` 是固定间隔的起点，使用 Unix 毫秒时间戳。`intervalMs` 是正整数毫秒数，须为安全整数。起点、起点加一次间隔和下次执行时间都须在 JavaScript `Date` 的有效范围内。起点在未来时，首次触发就是起点。起点已到或已过时，按起点加整数倍间隔安排下一次。
- `id` 标识这条计划，`name` 是已注册的任务名称。同名任务可以有多条计划。
- `input` 是每次触发时提交的 JSON 内容。新建时省略表示无内容，修改时省略保留原值，传 `null` 清空。没有内容时，计划响应省略此字段。合并不会改变计划本身的内容。
- `catchUp` 决定如何处理启动、接管或唤醒时已过期且尚未受理的触发。`latest` 补最近一次，`skip` 全部跳过。新建时省略取 `latest`，修改时省略保留原值。
- `nextAt` 是下一次触发的 Unix 毫秒时间戳。暂停后为 `null`。
- `lastRunId` 是这条计划最近一次已受理的任务标识，从未触发时为 `null`。用它查询 [tasks.list](#tasks-list) 核对执行结果。
- `lastScheduledAt` 是 `lastRunId` 对应的计划时间，使用 Unix 毫秒时间戳，从未触发时为 `null`。跳过和手动运行都不改动这两个字段。

| 操作 | 输入 | 成功时返回的 `data` |
| --- | --- | --- |
| `tasks.listPlans` | `null` | 全部计划 `Plan[]` |
| `tasks.createPlan` | `Schedule & { name: string, enabled?: boolean }` | 新建的 `Plan`，默认启用 |
| `tasks.updatePlan` | `Schedule & { id: string }` | 修改后的 `Plan`，可以更换计划类型，保留原任务和启用状态 |
| `tasks.pausePlan` | `{ id: string }` | 已暂停的 `Plan` |
| `tasks.enablePlan` | `{ id: string }` | 已启用的 `Plan` |
| `tasks.deletePlan` | `{ id: string }` | `true` |
| `tasks.run` | `{ name: string, input?: Json }` | 返回任务标识 `string`，合并时返回等待任务的原标识 |

调用 `updatePlan` 时，传入新类型需要的全部排期字段。新建、修改和重新启用都从未来的时刻开始。对已启用的计划再次调用 `enablePlan` 会保留原定时刻。手动运行不推进任何计划。多条计划并入同一任务时，各计划的 `lastRunId` 相同，分别保存自己的 `lastScheduledAt`。修改、暂停或删除计划后，已经受理的工作继续使用原任务标识。

恰好到点时，两种补跑方式都会触发这一次。已安排定时器的运行端若晚到不足一秒，且还没有跨到下一次计划时间，仍按时受理。重启接管没有这段容差。受理和推进计划一起保存，再次启动不重复受理。

## tasks.planHistory {#plan-history}

```ts
type PlanHistory = {
  plan: ((Daily | Weekly | Interval) & {
    id: string
    name: string
    enabled: boolean
    catchUp: CatchUp
  }) | null
  due: boolean | null
  scheduledAt: number | null
  acceptedAt: number | null
  runId: string | null
  status: 'onTime' | 'catchUp' | 'skipped' | 'notDue' | 'unknown'
  reason: 'onTime' | 'timerTolerance' | 'latest' | 'skip' | 'superseded'
    | 'paused' | 'offSchedule' | 'noHistory' | 'unrecorded'
}

callOperation('tasks', 'planHistory', { id, at })
// Promise<{ data: PlanHistory, version: string }>
```

`id` 是[执行计划](#plans)的标识，`at` 是要核对的确切计划时刻，传入 JavaScript `Date` 有效范围内的 Unix 毫秒整数。例如，上海时间 2026 年 6 月 4 日上午 9 点传入 `Date.parse('2026-06-04T09:00:00+08:00')`。查询不会受理任务，也不会推进计划。

后台使用 `await call('tasks', 'planHistory', { id, at })` 直接取得 `PlanHistory`。页面须在 `managementAccess.tasks.planHistory` [单独授权](../../guide/management.md)。计划列表和任务详情的权限各自独立。

- `plan` 是当时的排期，不含业务输入。每天和每周的安排使用保存的时区和[夏令时规则](#plans)。修改、暂停、重新启用或删除计划后，仍能用原标识核对旧时刻。
- `scheduledAt` 是与查询时刻匹配的计划时间。即使暂停，也能核对原定时刻。没有匹配的安排或无法还原排期时为 `null`。`due` 表示当时是否启用且到期，暂停或不在排期内时为 `false`，无法还原时为 `null`。
- `acceptedAt` 是受理这次计划请求的实际时间，`runId` 是对应的任务标识。合并后，各来源计划返回共同的任务标识。没有受理记录时两者均为 `null`。时间字段均使用 Unix 毫秒时间戳。

| `status` | `reason` | 含义 |
| --- | --- | --- |
| `onTime` | `onTime` / `timerTolerance` | 准时受理，或定时器在允许的延迟范围内唤醒 |
| `catchUp` | `latest` | 已补跑最近一次到期的工作 |
| `skipped` | `skip` | 按策略跳过错过的工作 |
| `skipped` | `superseded` | 同一计划有更新的到期时刻，只受理最近一次 |
| `skipped` | `paused` | 该时刻计划未启用 |
| `notDue` | `offSchedule` | 该时刻不在当时的排期内 |
| `unknown` | `noHistory` | 无法判断，缺少排期历史或查询了未来时刻 |
| `unknown` | `unrecorded` | 确认已到期，但没有记录怎样处理 |

查到 `runId` 后，用 [tasks.detail](#tasks-detail) 核对实际执行情况。受理时间和任务开始时间可能不同。对旧资料、未包含历史的备份或尚未处理的到期工作，不能从记录缺失推断停机或执行失败。[试用示例](../../examples/extensions/tasks.md#plan-history)

## tasks.sourcePlans {#source-plans}

```ts
callOperation('tasks', 'sourcePlans', { id })
// Promise<{ data: { id: string, at: number }[], version: string }>
```

`id` 是要查询的任务标识。后台用 `await call('tasks', 'sourcePlans', { id })` 直接取得数组。页面通过 `managementAccess.tasks.sourcePlans` 单独授权，默认仅限后台。

结果按计划时间升序列出所有已记录的来源。每项的 `id` 是计划标识，`at` 是该次触发对应的原计划时间（Unix 毫秒时间戳），可将整项传给 [tasks.planHistory](#plan-history)。多条计划合并时可查到每一条，计划后来被删除也能核对。未记录来源时返回空数组，例如仅由手动请求触发或旧资料缺少历史。

查询只返回标识和时间。查看计划安排、任务执行经过或[关联的消息](../push/api.md#source)需分别授权。[从消息查回来源计划](../../examples/update-reminders.md#trace)

## taskHistoryFields() {#task-history-fields}

```ts
function taskHistoryFields(
  tags: readonly string[],
): Record<
  'tasks:plan' | 'tasks:planRevision' | 'tasks:planHistory' |
  'tasks:run' | 'tasks:request' | 'tasks:attempt' | 'tasks:stopRequest',
  Record<string, readonly string[]>
>
```

从 `@rain-noyau/tasks` 导入。传入一组导出标记，返回可展开到 [Transfer 的 `fields`](../transfer/api.md#create-transfer-module) 中的字段声明。命中任一标记时，一并导出计划设置与输入、排期变更、触发和跳过的历史、请求内容和分组，以及每次执行的时间、状态、停止请求、最后进度和异常。请在请求内容里使用凭据引用，避免存放密钥。检查结果等业务数据由产品另外标记。

导入空目录和整份替换都按恢复时刻重新计算 `nextAt`，只保留严格晚于恢复时刻的安排。暂停的计划仍暂停。导入的 `pending` 变为 `skipped`，`running` 变为 `unconfirmed`，其他历史状态保留。导入的旧任务仅供核对，即使声明了 `safeToRetry` 也不会自动执行或接受手动重试。[对照原目录接管和备份恢复](./index.md#restore)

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

用 [watchOperation('tasks', 'list', signal)](../../api/client.md#watch-operation) 订阅列表。每次迭代都返回上述记录数组。需要查看具体进度时，另行授权并订阅 [tasks.detail](#tasks-detail)。

| 状态 | 含义 |
| --- | --- |
| `pending` | 触发已保存，等待运行。接管端登记同名任务后用原标识执行。 |
| `running` | 已领取此次触发，尚未写入完成记录。 |
| `stopped` | 任务响应取消或超时请求，已停止执行。 |
| `completed` | 产品函数成功结束，框架已保存完成记录。 |
| `skipped` | 从备份恢复的等待任务已跳过，保留原标识供核对。 |
| `unconfirmed` | 任务结果待确认。产品可按标识核对已经保存的业务资料。 |

任务在宿主正常运行期间因取消或超时中止时记为 `stopped`，其他异常记为 `unconfirmed`。如果宿主已发出退出信号，任务因宿主退出而抛错会保留 `running`，留给接管端处理。

接管端启动调度时，`pending` 进入执行队列。对于遗留的 `running`，只有最后一次执行没有停止请求、且同名任务声明了 `safeToRetry: true`，才会用原标识重新执行。其余记录转为 `unconfirmed`。接管时跳过 `stopped`、`completed`、`skipped` 和 `unconfirmed` 的记录。

## tasks.cancel {#tasks-cancel}

```ts
callOperation('tasks', 'cancel', { id })
// Promise<{ data: boolean, version: string }>
```

`id` 是 [tasks.run](#plans) 返回的任务标识。页面须在 `managementAccess.tasks.cancel` [单独授权](../../guide/management.md)。后台使用 `await call('tasks', 'cancel', { id })` 直接取得布尔值。

- 返回 `true` 表示已保存本次停止请求。框架随后通过本次执行的 `signal` 通知任务。
- 返回 `false` 表示任务未在运行或已有停止请求。同一次执行中，取消和超时只记录先保存的一次。任务标识无效或任务不存在时，调用会被拒绝。

停止请求不会强制结束任务，也不会撤销已保存的业务记录和待发消息。任务仍在运行时，同组下一项继续等待。收到通知后，可在安全的位置调用 `signal.throwIfAborted()`，或让支持该信号的异步操作抛出以 `signal.reason` 为原因的 `AbortError`，结束后记为 `stopped`。

如果任务已完成工作，正常返回并成功写入完成记录后显示 `completed`。超时后也遵循同一规则。回执丢失时，用 [tasks.detail](#tasks-detail) 核对本次执行的停止请求和最终状态。[试用取消和超时示例](../../examples/extensions/tasks.md#cancel)

## tasks.retry {#tasks-retry}

```ts
callOperation('tasks', 'retry', { id, attempt })
// Promise<{ data: boolean, version: string }>
```

`id` 是任务标识，`attempt` 是用户核对的[最近一次执行](#tasks-detail)的序号，从 1 开始。后台使用 `await call('tasks', 'retry', { id, attempt })` 直接取得布尔值。页面须在 `managementAccess.tasks.retry` [单独授权](../../guide/management.md)，查看详情、取消和手动运行的权限各自独立。

- 返回 `true` 表示已重新排队。仅当任务为 `unconfirmed` 或 `stopped`，当前任务声明了 `safeToRetry: true`，且能找到原请求和匹配的最近一次执行时才会受理。
- 返回 `false` 表示未受理。例如任务仍在运行、已经完成、等待执行、来自备份恢复、未声明可安全重试，或所选执行已过期。请刷新详情再核对。标识无效、任务不存在、执行序号无效或传入额外字段时，调用会被拒绝。

同一次执行只能受理一次重试。实际开始时，沿用原标识、分组和开始时的请求内容，包括已合并的输入，并在 `attempts` 中新增一项。若排队期间换端，接管端也须声明可安全重试。要更改输入，请用 [tasks.run](#plans) 提交新请求。

重试会从 `run` 的开头执行。产品按任务标识读取已保存的业务进度，决定下一步工作。重复登记同一条[可靠推送](../push/index.md)时，请沿用原渠道、目标、推送去重键和正文。只想重发失败的消息时，使用 [retryPush()](../push/api.md#manual-retry)。[试用手动重试](../../examples/extensions/tasks.md#retry)

## tasks.detail {#tasks-detail}

```ts
type TaskAttempt = {
  attempt: number
  startedAt: number
  endedAt: number | null
  durationMs: number | null
  status: 'running' | 'stopped' | 'completed' | 'unconfirmed'
  timedOutAt?: number
  stopRequest?: { reason: 'cancel' | 'timeout', requestedAt: number }
  progress: TaskProgress | null
  error: string | null
}
type TaskDetail = { id: string, name: string, status: string, attempts: TaskAttempt[] }

callOperation('tasks', 'detail', { id })
// Promise<{ data: TaskDetail, version: string }>
```

传入 `tasks.run` 返回的标识，也可以用 [tasks.list](#tasks-list) 的 `id` 或执行计划的 `lastRunId`。后台可用 `await call('tasks', 'detail', { id })` 直接取得 `TaskDetail`。页面须在 `managementAccess.tasks.detail` [单独授权](../../guide/management.md)。查询不会触发任务。

顶层的 `status` 与任务列表相同。`attempts` 按执行顺序排列，每次重试增加一项。等待首次执行或旧资料没有记录执行经过时，返回空数组。

获准查询详情的页面可用 `watchOperation('tasks', 'detail', signal, { id })` 订阅同一任务。每次迭代返回完整的 `TaskDetail`。用 `attempts.at(-1)?.progress` 读取最近一次执行已保存的进度。[订阅与重连示例](../../examples/update-reminders.md#subscribe)

| 字段 | 含义 |
| --- | --- |
| `attempt` | 同一任务标识下的执行序号，从 1 开始 |
| `startedAt`、`endedAt` | 开始和结束时的 Unix 毫秒时间戳，结束时间未知时为 `null` |
| `durationMs` | 结束时间减开始时间，单位为毫秒。未记录结束时间或时钟回拨使结果为负时为 `null` |
| `status` | 本次执行正在运行、已停止、已完成或结果待确认 |
| `timedOutAt` | 确认超时时给出本次执行的到期时间 `startedAt + timeoutMs`，单位为 Unix 毫秒。计时器未及运行就已结束时，仍会有此字段，且不会补发停止请求 |
| `stopRequest` | 首次停止请求的原因和 Unix 毫秒时间戳。`cancel` 表示手动取消，`timeout` 表示超时。没有请求时省略此字段 |
| `progress` | 本次执行最后一次成功保存的[进度](#report)，未报告时为 `null` |
| `error` | 记录到的异常消息，没有已知异常时为 `null` |

强退后接管时，未写入结束记录的那次执行变为 `unconfirmed`，保留最后进度，结束时间、耗时和异常均为 `null`。即使重试已完成，也能查到上一次结果待确认的经过。[试用进度报告与查询](../../examples/extensions/tasks.md#progress)

## 在任务中确认保存结果

`await call(...)` 成功时，只确认这次调用提交的修改。页面和任务修改同一字段时，按框架受理顺序，以最后一次成功提交的值为准。保存因空间不足失败时，`call` 抛出从 `@rain-noyau/extension-contract/client` 导出的 `OperationError`，其 `rejected` 为 `true`，`status` 为 `507`。本次调用的所有修改都已撤销。

回执丢失时，先将该次保存视为「保存结果待确认」，恢复后调用产品的读取操作核对已提交的值。任务函数成功返回且 `tasks.list` 能读到 `completed` 时，才确认整次任务已完成。

[从两个运行端核对结果](../../examples/extensions/tasks.md) · [HTTP 端点](./http.md)
