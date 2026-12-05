# Push 渠道与调用方法

## createPushModule()

从 `@rain-noyau/push` 导入。将返回的模块放进共享产品入口的 `modules`。

```ts
function createPushModule(channels: readonly PushChannel[]): ProductModule
```

`channels` 包含产品选择的推送实现包。每个实现提供唯一的稳定标识，以及可用性检查和发送方法。注册时只登记渠道，直到产品发起发送才调用它。返回的模块标识为 `push`。

## PushChannel

渠道作者从 `@rain-noyau/push` 导入以下类型。`Json` 表示 JSON 值。

```ts
type PushMessage = { target: string | { [key: string]: Json }; message: string }
type PushRequest = PushMessage & { channel: string }
type ChannelAvailability = { available: true } | { available: false; reason: string }
type ChannelResult =
  | { status: 'accepted'; receipt: string }
  | { status: 'failed' | 'unconfirmed'; reason: string }

interface PushChannel {
  readonly id: string
  availability(signal: AbortSignal): ChannelAvailability | Promise<ChannelAvailability>
  send(input: PushMessage, signal: AbortSignal): ChannelResult | Promise<ChannelResult>
}
```

- `id` 使用有效 Unicode 文本，至少含一个非空白字符，且不能含空字符（U+0000）。
- `availability()` 在当前运行端检查所需配置和能力。返回 `available: false` 时提供原因，框架记录 `unavailable` 并将原因交给产品。检查抛错也按本端不可用处理。
- `send()` 接收产品指定的目标和消息。目标可以是名称，也可以是渠道认识的 JSON 对象，例如 `{ group: "编辑组" }`。网络渠道可以把 `signal` 与自己的超时信号传给请求，以响应宿主退出。

| 渠道观察到的结果 | 应返回的结果 |
| --- | --- |
| 服务按渠道约定明确接受 | 将实际收到的确认凭证放入 `receipt`。例如消息服务可返回 `{ status: 'accepted', receipt: '42' }`。若 webhook 明确约定 HTTP 204 即表示接受，可记录 `{ status: 'accepted', receipt: 'HTTP 204' }`。 |
| 服务明确拒绝 | `{ status: 'failed', reason: '目标不存在' }` |
| 请求发出后断线、超时或只获得异步受理通知 | `{ status: 'unconfirmed', reason: '尚无最终回执' }` |

发送方法抛错或返回的回执不完整时，框架保留「结果待确认」。`receipt` 和 `reason` 需要包含非空白文本。

## sendPush() 与 listPushRecords()

产品页面从 `@rain-noyau/push/client` 导入这两个方法。请求和记录类型从 `@rain-noyau/push` 导入。

```ts
type PushResult = ChannelResult | { status: 'unavailable'; reason: string }
type PushRecord = { id: string; channel: string; target: PushMessage['target']; result: PushResult }

function sendPush(input: PushRequest): Promise<PushRecord>
function listPushRecords(): Promise<PushRecord[]>
```

`sendPush()` 每次调用发起一次新的发送。框架先将渠道和目标随资料目录保存，再调用可用渠道，并在记录最终结果后返回。服务拒绝或请求断线时，Promise 也会兑现，产品可查看 `result.status`。选用未注册的渠道时，请求被拒绝。

`listPushRecords()` 无参数，返回当前资料目录中的发送记录。可用 `id` 核对同一次发送。渠道还在等待回执时也能查到该条记录，此时状态为 `unconfirmed`。回执丢失或换端后，先重读记录；打开资料目录和查询都不会触发重发。

后台任务可以通过 `await call('push', 'send', input)` 与 `await call('push', 'list')` 取得相同的记录。产品若声明任务可安全重试，需要确保按原任务标识重跑时也能避免重复产生业务副作用。[后台任务的重试约定](../tasks/api.md)
