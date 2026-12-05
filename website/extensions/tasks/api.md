# Tasks 方法与模块操作

## createTasksModule()

```ts
function createTasksModule(tasks: readonly TaskDefinition[]): ProductModule

interface TaskDefinition {
  name: string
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
| `running` | 已领取此次触发，任务完成情况尚未确认。 |
| `completed` | 产品函数成功结束，框架已保存完成记录。 |
| `unconfirmed` | 任务抛错或运行中断，产品可按标识核对已经保存的业务资料。 |

接管时，框架查看随资料保存的状态。`pending` 会重新进入执行队列。一旦领取记录提交为 `running`，强制终止可能发生在产品函数调用前后；接管端会将这样的记录标为 `unconfirmed`，供产品核对。

[从两个运行端核对结果](./index.md) · [HTTP 端点](./http.md)
