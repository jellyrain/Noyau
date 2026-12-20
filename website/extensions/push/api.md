# Push 渠道与调用方法

## createPushModule()

从 `@rain-noyau/push` 导入。将返回的模块放进共享产品入口的 `modules`。

```ts
interface PushOptions {
  reliable?: boolean
  managed?: boolean
  credentials?: {
    resolve(ref: string): Promise<{ available: true; value: string } | { available: false; reason: string }>
  }
}
function createPushModule(channels: readonly PushChannel[], options?: PushOptions): ProductModule
```

`channels` 包含产品选择的推送实现包。每个实现提供唯一的稳定标识，以及可用性检查和发送方法。返回的模块标识为 `push`。默认只接入即时发送。传入 `{ reliable: true }` 后，业务模块可在保存时登记待发消息，当前持有资料目录的运行端就绪后会处理已保存的待发消息。

设置 `managed: true` 可[从产品页面管理渠道](./index.md#managed)。桌面和 Server 需使用相同的管理选项。省略时保留原即时发送权限和按请求指定目标的方式。

需要按引用鉴权时，传入 `credentials`，即 [createCredentialsModule()](../credentials/api.md) 返回的凭据模块。要让页面管理凭据，还需在产品入口注册该模块并另行授权。参阅[缺少凭据时保留待发消息](./index.md#credentials)。

## 渠道配置与测试 {#managed}

产品页面从 `@rain-noyau/push/client` 导入这些方法。类型从 `@rain-noyau/push` 导入。需要在产品入口设置 `managed: true`。后台通过 `call('push', 操作名, 输入)` 取得相同的返回值，操作名见下表。

```ts
type ChannelSettings = {
  channel: string
  target: PushMessage['target']
  credentialRef?: string
  enabled: boolean
}
type ChannelStatus = {
  channel: string
  target?: PushMessage['target']
  credentialRef?: string
  enabled: boolean
  availability: ChannelAvailability
}

function listPushChannels(): Promise<ChannelStatus[]>
function configurePushChannel(input: Omit<ChannelSettings, 'enabled'>): Promise<ChannelSettings>
function setPushChannelEnabled(input: { channel: string; enabled: boolean }): Promise<ChannelSettings>
function testPushConnection(input: { channel: string }): Promise<ChannelAvailability>
function sendTestPush(input: { channel: string; message: string }): Promise<PushRecord>
```

| 操作名 | 参数和结果 |
| --- | --- |
| `channels` | 无参数。列出已注册或保存过的渠道。首次配置前没有 `target`。`availability` 按当前运行端重新判断，停用、缺少配置或未注册时包含原因。 |
| `configure` | 传入已注册的 `channel` 和 `target`，按渠道要求指定 `credentialRef`，保存并返回配置。首次配置默认停用，修改目标沿用原启用状态。不要在目标中放入凭据。 |
| `setEnabled` | 传入已配置的渠道和布尔值 `enabled`，返回更新后的配置。 |
| `testConnection` | 指定渠道，返回连接是否可用以及失败原因。不会发送消息或新增发送历史。 |
| `testSend` | 指定渠道和消息正文，向已保存目标发起一次即时发送。返回与 `sendPush()` 相同的发送记录。不能在请求中更换目标。 |

开启管理后，以上操作和原来的 `send` 均为[逐项授权的管理操作](../../api/product-entry.md)，默认只允许后台调用。`send` 仍要求提供 `target`，与已保存的目标不一致时拒绝请求。目标对象的字段顺序不影响比较。未配置目标时不能发送，已停用或当前端配置不可用时记录为 `unavailable`。已开始投递的消息需要继续核对回执。

渠道声明了 `credentialRefs` 时，每次配置都要传其中一个 `credentialRef`，包括改目标时。没有声明的渠道不接受引用。配置和状态仅返回引用。检查连接、测试发送和即时发送只使用已保存的引用。在本端找不到引用、未接入凭据模块或凭据不可用时，查看 `availability.reason`。换端接管时，当前产品入口仍须允许这份引用。

同时设置 `reliable: true` 时，缺少凭据的提醒保留为 `pending`，定时重新检查，不计入发送次数。目标仍启用时，重新授权后自动续发。停用或改目标会跳过原目标尚未发出的提醒。登记时渠道尚未配置、已停用或目标不一致，也会保留 `skipped` 记录和去重依据。重新启用不会重播这些提醒。等待回执期间停用或换目标，即使随后切回，旧消息也不会再尝试发送。若渠道明确拒绝受理且原本可以重试，历史显示 `skipped`。回执丢失仍显示 `unconfirmed`，已经受理的保留回执。历史记录仍按原目标查询。

## registerPush() {#register-push}

业务模块从 `@rain-noyau/push` 导入。完整示例见[让提醒随业务保存一起生效](../../examples/extensions/push.md#reliable)。

```ts
type ReliablePushRequest = PushRequest & { dedupKey: string }
function registerPush(use: UseModel, input: ReliablePushRequest): PushRecord
```

- `use` 是当前 [Operation](../../api/product-entry.md#operation) 或事务回调接收的函数，只在该次事务内有效。
- `input` 包含已注册的 `channel`、目标 `target`、正文 `message` 和 `dedupKey`。推送去重键是有效 Unicode 文本，至少包含一个非空白字符，不能含 U+0000。可用稳定的业务事件编号生成它。
- 同步返回一条 `PushRecord`。首次登记可投递的提醒时状态为 `pending`，受管理渠道可能返回 [`skipped`](#managed)。保存失败会同时撤销业务变更和登记。保存成功后，运行端才会检查渠道并发送。业务保存成功和渠道返回 `accepted` 要分别核对。

同一资料目录内按渠道、目标、推送去重键识别重复登记。目标对象的字段顺序不影响判断，数组元素的顺序会影响判断。同文重试返回原记录及当前结果。正文不同会抛出 `InvalidDraft`，即使业务代码捕获了冲突，本次保存仍会撤销。给另一个目标发送时可以沿用同一个键。要明确再发一次，使用新键。

未启用可靠推送、首次登记的渠道未注册或输入无效时，登记会抛出 `InvalidDraft`。业务模块无法通过登记函数访问推送模块的模型。

## pushHistoryFields() {#history-fields}

从 `@rain-noyau/push` 导入，配合启用了可靠推送的模块与 [createTransferModule()](../transfer/api.md#create-transfer-module) 使用。

```ts
function pushHistoryFields(
  tags: readonly string[],
): Record<string, Record<string, readonly string[]>>
```

传入导出标记列表，返回可展开到 `fields` 的字段声明。命中标记时，同时收录即时发送记录和可靠推送历史，包括目标、结果、尝试次数、逐次投递时间与回执或原因、去重依据和首次登记任务的标识。要在恢复后查看任务和来源计划的详情，还需用 [taskHistoryFields()](../tasks/api.md#task-history-fields) 一起导出任务历史。可靠推送只导出正文摘要，已清理的记录恢复后仍不显示。

导入时，`pending` 转为 `skipped`，其他结果保持原状。所有导入的提醒都停止自动投递，包括支持去重的渠道上仍待确认的记录。接管同一个资料目录时，运行端继续处理待发消息。[恢复示例](../../examples/extensions/push.md#restore-history)

## PushChannel

渠道作者从 `@rain-noyau/push` 导入以下类型。`Json` 表示 JSON 值。

```ts
type PushMessage = { target: string | { [key: string]: Json }; message: string }
type PushRequest = PushMessage & { channel: string }
type ChannelAvailability = { available: true } | { available: false; reason: string }
type ChannelResult =
  | { status: 'accepted'; receipt: string }
  | { status: 'failed'; reason: string; retryable?: boolean }
  | { status: 'unconfirmed'; reason: string }

type PushCredential = { readonly ref: string; readonly value: string }
type TargetBindingResult =
  | { preview: Json }
  | { reason: string }
  | { target: PushMessage['target']; credentialRef?: string }

interface PushChannel {
  readonly id: string
  readonly credentialRefs?: readonly string[]
  readonly immediateOnly?: boolean
  readonly deduplicates?: boolean
  bindTarget?(input: unknown): TargetBindingResult
  normalizeTarget?(target: PushMessage['target']): PushMessage['target']
  validateTarget?(target: PushMessage['target'], credentialRef?: string): string | undefined
  testConnection?(signal: AbortSignal, credential?: PushCredential): ChannelAvailability | Promise<ChannelAvailability>
  availability(signal: AbortSignal, credential?: PushCredential): ChannelAvailability | Promise<ChannelAvailability>
  send(input: PushMessage, signal: AbortSignal, reminderId?: string, credential?: PushCredential): ChannelResult | Promise<ChannelResult>
}
```

- `id` 使用有效 Unicode 文本，至少含一个非空白字符，且不能含空字符（U+0000）。
- `credentialRefs` 列出产品允许本渠道使用的凭据引用。传入时必须启用 `managed`，并提供非空列表。每个引用的文本要求与 `id` 相同。未声明时，渠道方法的 `credential` 为 `undefined`。
- 每次检查或投递前，框架按保存的引用向当前端取值。渠道的检查和本次发送共用只读的 `credential`。仅用 `value` 向受信任的服务鉴权，避免在日志、回执和错误中包含任何敏感内容。传入凭据时，框架不回显抛出的异常，并会隐藏包含完整凭据原文的 `reason` 或 `receipt`。渠道仍应自行过滤服务返回的内容。
- `immediateOnly` 默认为 `false`。[桌面通知](../push-desktop/index.md)等仅允许即时发送的渠道设为 `true`。即使模块启用了可靠推送，首次登记这类消息也只留下 `skipped` 历史和去重依据，不进入待发队列。接管时会跳过这类渠道已有的待发消息。使用 `send` 或 `testSend` 在本端尝试一次。
- `deduplicates` 默认为 `false`。仅当渠道能保证同一 `reminderId` 的重复请求不会产生多条消息时才声明为 `true`。这项保证必须覆盖两端交接和进程重启。
- `bindTarget()` 接收 `configure` 请求中的 `binding`，由渠道解析[绑定步骤](../push-qq-bot/api.md#binding)。返回 `{ preview }` 时把 `preview` 交给调用方，返回 `{ reason }` 时拒绝请求。这两种结果均不改配置。返回 `{ target, credentialRef? }` 时，推送模块按手填目标的规则校验、保存并跳过旧目标的待发消息。
- `normalizeTarget(target)` 同步返回比较配置、可靠推送去重和查询历史时使用的统一目标。发送和历史记录保留原目标。省略时保留原值。不同写法若对应同一接收目标，应始终返回相同的值。
- `validateTarget()` 在保存配置或登记可靠推送前同步检查目标格式。使用凭据引用的渠道还会收到 `credentialRef`，并在每次取用凭据前重新校验，方便核对[应用和凭据引用的组合](../push-qq-bot/api.md)。返回 `undefined` 表示通过，返回错误说明时拒绝保存。实现应只接受产品允许的目标，服务地址和鉴权信息由宿主提供。
- `testConnection()` 在启用状态和本端可用性检查通过后，单独检查连接并返回结果。没有提供此方法时，测试会提示渠道不支持连接检查。检查和发送返回的原因及回执会展示给用户，请勿包含凭据。
- `availability()` 在当前运行端检查所需配置和能力。返回 `available: false` 时提供原因。即时发送记录为 `unavailable`，可靠推送保留原目标的 `pending` 记录。检查抛错也按本端不可用处理。
- `send()` 接收产品指定的目标和消息。目标可以是名称，也可以是渠道认识的 JSON 对象。网络渠道可以把 `signal` 与自己的超时信号传给请求，以响应宿主退出。可靠推送的第三个参数 `reminderId` 是该条推送记录的 `id`，所有尝试都使用同一个编号。即时发送时它为 `undefined`。

| 渠道观察到的结果 | 应返回的结果 |
| --- | --- |
| 服务按渠道约定明确接受 | 将实际收到的确认凭证放入 `receipt`。仅当服务明确约定某个 HTTP 状态码即表示接受时，才可将该状态码作为回执。 |
| 服务明确拒绝 | `{ status: 'failed', reason: '目标不存在' }` |
| 服务明确未受理，稍后可恢复 | `{ status: 'failed', reason: '渠道繁忙', retryable: true }` |
| 请求发出后断线、超时或只获得异步受理通知 | `{ status: 'unconfirmed', reason: '尚无最终回执' }` |

发送方法抛错或返回的回执不完整时，框架保留「结果待确认」。`receipt` 和 `reason` 需要包含非空白文本。

### 可靠推送何时重试 {#retry}

每条可靠推送自动投递最多尝试 3 次，包含首次发送和换端后的尝试。运行端在调用渠道前将尝试次数与 `unconfirmed` 一起保存。即使进程在发送途中退出，接管端仍可核对已开始的尝试。[手动重试](#manual-retry)会继续累计次数，每次单独发起。

- 可用性检查未通过时，运行端保留原目标，定时重新检查并更新原因。检查不会消耗发送次数。
- 明确未受理且返回 `retryable: true` 时，记录先回到 `pending`，等待下一次尝试。达到上限后保留 `failed` 和渠道返回的原因。没有标为可恢复的明确拒绝会立即停止重试。
- 在途退出、断线或回执不完整时，结果为 `unconfirmed`。只有原发送端和当前端都声明渠道按提醒编号去重，且未达到上限，才会用同一个编号重试。若历史尝试仍待确认，后续一次拒绝也无法证明此前的消息未被接受。
- 已接受、已跳过和从备份恢复的提醒不会重发。即时发送始终只尝试一次。

## sendPush() 与 listPushRecords()

产品页面从 `@rain-noyau/push/client` 导入这两个方法。请求和记录类型从 `@rain-noyau/push` 导入。

```ts
type PushResult = ChannelResult
  | { status: 'unavailable' | 'skipped'; reason: string }
  | { status: 'pending'; reason?: string }
type PushRecord = {
  id: string
  channel: string
  target: PushMessage['target']
  dedupKey?: string
  attempts?: number
  result: PushResult
}

function sendPush(input: PushRequest): Promise<PushRecord>
function listPushRecords(filter?: { channel?: string; target?: PushMessage['target'] }): Promise<PushRecord[]>
```

`sendPush()` 每次调用发起一次新的发送。框架先将渠道和目标随资料目录保存，再调用可用渠道，并在记录最终结果后返回。服务拒绝或请求断线时，Promise 也会兑现，产品可查看 `result.status`。选用未注册的渠道时，请求被拒绝。

`listPushRecords()` 默认返回当前资料目录中的全部可见记录。可以按 `channel`、`target` 或两者一起筛选，即时发送、测试消息和可靠推送都使用相同的筛选规则。可靠推送记录包含 `dedupKey` 和 `attempts`。`pending` 表示等待首次发送或重试，`attempts` 从 `0` 开始累计，渠道暂不可用时可查看 `reason`。可用 `id` 核对同一次发送。渠道还在等待回执时也能查到该条记录，此时状态为 `unconfirmed`。回执丢失或换端后，先重读记录。查询不会触发重发。

用 [watchOperation('push', 'list', signal, filter)](../../api/client.md#watch-operation) 订阅发送状态。`filter` 可省略，筛选规则与 `listPushRecords()` 相同。每次迭代返回当前的 `PushRecord[]`，无需授予投递详情权限。若目标含敏感信息，请省略目标筛选，在页面上筛选结果，避免将目标写入 URL。[订阅与重连示例](../../examples/update-reminders.md#subscribe)

默认情况下，获准访问产品的局域网访客也能查询和订阅列表。要将列表限制为本机可读，请先把 `list` 加入推送模块的 `management`，再设置 `managementAccess.push.list`。已有页面目录 `page` 和推送模块 `push` 时，可以在产品入口中这样声明。

```js
module.exports = {
  page,
  modules: [{ ...push, management: [...push.management, 'list'] }],
  managementAccess: { push: { list: 'local' } },
}
```

后台任务可以通过 `await call('push', 'send', input)` 与 `await call('push', 'list')` 取得相同的记录。产品若声明任务可安全重试，需要确保按原任务标识重跑时也能避免重复产生业务副作用。[后台任务的重试约定](../tasks/api.md)

## getPushDetail() {#detail}

产品页面从 `@rain-noyau/push/client` 导入，类型从 `@rain-noyau/push` 导入。后台调用 `await call('push', 'detail', { id })`。需要在 `createPushModule()` 中启用 `reliable`。

```ts
type PushAttempt = {
  attempt: number
  startedAt: number | null
  endedAt: number | null
  result: ChannelResult
}
type PushDetail = { record: PushRecord; attempts: PushAttempt[] }

function getPushDetail(input: { id: string }): Promise<PushDetail>
```

- `id` 是登记时返回的消息编号，也可以从 `listPushRecords()` 中取得。编号不存在、属于即时发送或已清理时，请求会被拒绝。
- `record` 与同一时刻的列表记录一致。`channel` 和 `target` 是历次发送使用的原渠道和目标。`record.attempts` 为累计次数，`record.result` 为整条消息的当前结果。
- `attempts` 按发送顺序排列，序号 `attempt` 从 1 开始。时间均为 Unix 毫秒时间戳。`startedAt` 是运行端准备调用渠道时记录的时间，`endedAt` 是本次调用结束的时间。仍在等待回执或在途强退未记录结束时间时，`endedAt` 为 `null`。
- 每次的 `result` 是[本次渠道结果](#pushchannel)。例如，暂时拒收时本次是 `failed`，整条消息可能仍为 `pending`。后续受理会追加一条带回执的 `accepted`，无法据此判断收件人是否已读。一次断线后又收到明确拒绝时，先前尝试仍有可能已被受理。

缺少凭据等可用性检查失败不会新增尝试。旧资料如果只有累计次数和最后一次明确失败的结果，`attempts` 会保留这次失败的原序号和原因，`startedAt` 和 `endedAt` 都为 `null`。例如旧资料只知道第 3 次失败，重试后可查到第 3、4 次，第 1、2 次没有记录。查询不会触发发送。传入凭据的渠道沿用[回执和原因的隐藏规则](#pushchannel)。

默认仅后台可调用。使用 `managementAccess: { push: { detail: 'local' } }` 允许桌面 App 和独立 Server 本机页面查询。改为 `'guest'` 后，获准访问的局域网访客也可查询。可以查看列表的访客需要另获详情权限。[按消息编号核对重试](../../examples/extensions/push.md#detail)

## retryPush() {#manual-retry}

产品页面从 `@rain-noyau/push/client` 导入。需要启用 `reliable: true`。默认只有后台可调用 `await call('push', 'retry', { id, attempts })`。为本机页面设置 `managementAccess: { push: { retry: 'local' } }`，改为 `'guest'` 后也允许获准访问的局域网访客调用。查看列表或查询详情都不会授予重试权限。

```ts
type PushRetryResult =
  | { retried: true; record: PushRecord }
  | { retried: false; reason: string }

function retryPush(input: { id: string; attempts: number }): Promise<PushRetryResult>
```

- `id` 是可靠推送的消息编号。运行端沿用原渠道、目标和正文，不能传入替代值。
- `attempts` 是用户选择失败项时，列表中这条记录的累计尝试次数，必须是正整数。不要传详情中 `attempts` 数组的长度，旧资料可能只保留了部分投递经过。
- `retried: true` 表示已尝试一次，`record` 为更新后的记录。查看 `record.result` 核对回执或原因。手动发送不会启动下一轮自动投递，即使渠道返回 `retryable: true`。再次明确失败后，可让用户针对新的 `attempts` 决定是否再试。
- `retried: false` 表示没有发起新发送，`reason` 说明原因。缺少凭据时原失败不变，补齐后由用户再次发起。迟到或重复的请求不会消费下一次失败。输入格式无效时请求会被拒绝。

只有结果为 `failed`、正文仍在且原渠道和目标仍有效的可靠推送才可重试。受管理渠道停用或换目标后，原来的失败项永久失去资格，即使重新启用或切回原目标。旧资料未记录失败时的目标版本，只有从未停用或换过目标的受管理渠道可以重试。

等待自动重试、发送中、已受理、已跳过、发送结果待确认的消息均不能重试。即时发送、已清理的记录和从备份恢复的历史也不能重试。请求中断时先刷新记录，遇到 `unconfirmed` 请先核对渠道的接收记录。[只重试一条失败消息](../../examples/extensions/push.md#manual-retry)

## listTaskPushIds() 与 getPushSourceTask() {#source}

产品页面从 `@rain-noyau/push/client` 导入。需要启用 `reliable: true`。

```ts
function listTaskPushIds(input: { runId: string }): Promise<string[]>
function getPushSourceTask(input: { id: string }): Promise<string | null>
```

| 页面方法 | 后台调用 | 返回值 |
| --- | --- | --- |
| `listTaskPushIds({ runId })` | `call('push', 'messagesForTask', { runId })` | 由该任务首次登记且尚未清理的可靠推送编号数组。无关联记录时返回 `[]` |
| `getPushSourceTask({ id })` | `call('push', 'sourceTask', { id })` | 指定消息首次登记时的任务标识。由页面直接保存或旧资料没有记载时返回 `null` |

`runId` 是任务标识，`id` 是可靠推送的消息编号。任务通过 `call` 调用业务操作，在事务内调用 [registerPush()](#register-push) 即可自动记录来源。分步提交时每笔保存分别生效。撤销一笔保存会同时撤销对应的关联。重复登记沿用原记录，首次来源缺失时也不会补写。即时发送、编号不存在或已清理的消息无法反查，请求会被拒绝。

两项操作默认仅供后台使用。页面在 `managementAccess.push` 中分别设置 `messagesForTask`、`sourceTask`。查询只返回关联标识，查看[逐次回执](#detail)、[任务进度](../tasks/api.md#tasks-detail)和[来源计划](../tasks/api.md#source-plans)需另行授权。[双向排查示例](../../examples/update-reminders.md#trace)

## clearPushHistory() {#clear-history}

产品页面从 `@rain-noyau/push/client` 导入。后台可以调用 `await call('push', 'clearHistory')`。

```ts
function clearPushHistory(): Promise<number>
```

无参数，返回这次清理的记录数，每条可靠推送只计一次。保留待发和发送结果待确认的记录及其逐次投递历史。清理可靠推送历史时移除消息正文、任务关联和逐次投递历史，保留识别同一次登记所需的信息、正文摘要和原回执。再次登记同一提醒仍会返回原记录，不会将它重新加入列表或再次发送。

这是管理操作，默认仅后台可用。要向桌面 App 和独立 Server 本机入口开放，在产品入口声明 `managementAccess: { push: { clearHistory: 'local' } }`。
