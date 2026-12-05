# Tasks 方法与模块操作

## createTasksModule()

```ts
function createTasksModule(tasks: readonly TaskDefinition[]): ProductModule

interface TaskDefinition {
  name: string
  safeToRetry?: boolean
  trigger: TaskTrigger
  run(context: TaskContext): void | Promise<void>
}

type TaskTrigger = (submit: () => Promise<string>, signal: AbortSignal) => void

interface TaskContext {
  readonly id: string
  readonly signal: AbortSignal
  call(module: string, operation: string, input?: Json): Promise<Json | void>
}
```

从 `@rain-noyau/tasks` 导入。返回模块标识为 `tasks` 的产品模块，将它加入 `ProductEntry.modules` 即可注册。每个任务使用唯一、非空的 `name`，两端须使用相同的名称才能交接待执行记录。

- `trigger` 在持有目录的宿主就绪后调用一次，用于同步订阅触发条件。条件满足时调用 `submit()`，返回的 Promise 在待执行记录提交后兑现，值为此次触发的任务标识。自定义触发器应在 `signal` 中止时取消订阅。退出后提交新触发会被拒绝。
- `run` 接收已持久保存的 `id`。用 `call()` 调用产品入口已注册的模块操作，默认输入为 `null`，返回操作结果。任务应等待它发起的业务操作完成。函数正常返回后，框架提交该标识的完成记录。
- `safeToRetry` 默认为 `false`。设为 `true` 表示产品能用原标识重复调用 `run`，且业务结果正确。产品可把标识和副作用一起保存，也可以按标识保存进度，重试时从下一项继续。
- 收到退出信号时，长任务应收尾并结束访问。业务尚未完成时可以调用 `signal.throwIfAborted()` 报告中断。在途写入可以提交，退出后发起的新业务调用会被拒绝。目录在任务收尾、在途操作完成且资料文件关闭后释放。

## every()

```ts
function every(milliseconds: number): TaskTrigger
```

返回按间隔触发的条件。`milliseconds` 是 1 到 2,147,483,647 之间的整数，超出范围会抛出 `RangeError`。首次触发在当前端就绪后经过一个完整间隔发生，此后每个间隔产生一个新标识。接管后重新开始计时。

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
| `unconfirmed` | 任务结果待确认。产品可按标识核对已经保存的业务资料。 |

任务在宿主正常运行期间抛错时，框架将该标识记为 `unconfirmed`。如果宿主已发出退出信号，任务抛错（例如调用 `signal.throwIfAborted()`）会保留 `running`，留给接管端处理。

接管端启动调度时，`pending` 进入执行队列。对于遗留的 `running`，只有同名任务声明了 `safeToRetry: true` 才会用原标识重新执行，其余记录转为 `unconfirmed`。接管时跳过 `completed` 和已经标为 `unconfirmed` 的记录。

## 在任务中确认保存结果

`await call(...)` 成功时，只确认这次调用提交的修改。页面和任务修改同一字段时，按框架受理顺序，以最后一次成功提交的值为准。保存因空间不足失败时，`call` 抛出从 `@rain-noyau/extension-contract/client` 导出的 `OperationError`，其 `rejected` 为 `true`，`status` 为 `507`。本次调用的所有修改都已撤销。

回执丢失时，先将该次保存视为「保存结果待确认」，恢复后调用产品的读取操作核对已提交的值。任务函数成功返回且 `tasks.list` 能读到 `completed` 时，才确认整次任务已完成。

[从两个运行端核对结果](./index.md) · [HTTP 端点](./http.md)
