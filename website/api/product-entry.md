# 产品声明

## ProductEntry {#product-entry}

从 `@rain-noyau/extension-contract` 导入此类型。桌面 App 和独立 Server 接收相同结构的产品入口。

```ts
interface ProductEntry {
  page: string
  verificationPage?: string
  modules: readonly ProductModule[]
  maxDraftBytes?: number
  migration?: {
    version: number
    additionalBytes?: number
    steps?: Readonly<Record<number, (directory: string) => undefined>>
    validate(directory: string): undefined
  }
}
```

| 字段 | 用途 |
| --- | --- |
| `page` | 包含 `index.html` 的前端构建目录。两端都从这里加载页面。 |
| `verificationPage` | 可选。独立 Server 在局域网访客通过验证前提供的独立前端构建目录，包含 `index.html` 和验证所用的静态资源。省略时，未验证访客访问产品返回 403。桌面 App 仅使用 `page`。 |
| `modules` | 要注册的业务模块列表。`system` 是内置模块的保留标识。每个业务模块使用唯一的 `id`，页面用这个标识调用它的操作。 |
| `maxDraftBytes` | 单次业务模块请求正文的字节数上限，须为正的安全整数。默认值为 1,048,576（1 MiB），超限请求返回 HTTP 413。 |
| `migration` | 声明目标资料版本、逐版本迁移步骤和目标资料校验函数。省略时使用 v1。 |

[接入页面与业务模块](../guide/product-entry.md)

## 迁移历史资料 {#migration}

`migration.version` 是目标资料版本，须为正的安全整数。空资料目录直接以目标版本初始化。已有资料且尚无版本记录的目录从 v1 开始。

`steps[n](directory)` 把 v`n` 升到 v`n + 1`。核心在执行第一步前核对整条路径，并逐字节读取整份资料和迁移副本以比对摘要。保护范围包括未注册模块的记录、附件、设置、未分类文件及缓存。迁移前会拒绝无法隔离的链接（包括绝对链接、指向目录外的链接）和无法复制的文件。

如果步骤会扩充资料或生成临时文件，用 `additionalBytes` 声明执行整条路径时所需的额外峰值空间，单位为字节，须为非负的安全整数，默认值为 `0`。核心将这项预算加上完整副本的占用量，剩余空间不足时会在第一步前报告失败。

步骤只能改动传入的副本目录。安装完成后，核心将实际资料目录传给 `validate(directory)`。在这里用产品的目标格式读回正文和关联的附件，校验失败时抛出错误。两种回调都同步完成，返回 `undefined`。目标资料通过校验并成功打开后，单独迁移才清理保护点。

### openProduct()

```ts
function openProduct(product: HostProduct, directory: string, options?: MigrationOptions): ProductSession

interface MigrationOptions {
  retryMigration?: boolean
  upgrading?: boolean
  upgradeId?: string
}
```

从 `@rain-noyau/core` 导入。参数依次为共享产品入口、资料目录和本次打开的选项。返回的会话提供 `handle()`、`startBackground()` 和 `close()`。

- 迁移失败或中断后，任一端接管时会先恢复起始版本。需要较新版本的程序收到核心导出的 `MigrationRecoveryError`，其 `message` 包含失败原因，`restoredVersion` 是已恢复的版本号。兼容版本可以打开目录，并从 `session.migrationFailure` 读取提示。用户选择重试后，在本次启动传入 `{ retryMigration: true }`。
- 升级宿主同时需要迁移资料时，传入 `{ upgrading: true }`。会话保留保护点，只放行模块在 `observable` 中声明的读取操作，并以只读事务执行。业务写入、分步提交操作和后台任务在等待确认期间暂停。宿主从原目录读到预期数据、确认整次升级成功后，调用无参数的 `session.confirmUpgrade(): void`，再调用 `session.startBackground()`。确认后若清理中断，下次打开继续使用目标版本并清理残留。程序文件的切换和回退由升级宿主负责。

`session.close(reason?: unknown): void | Promise<void>` 停止受理操作并释放资料目录。有在途操作时，返回的 Promise 会等它们收尾。请使用 `await session.close()` 等待关闭完成。随升级迁移还在等待确认时，正常关闭会恢复起始资料，并将传入的 `reason` 记录为失败原因。如果进程强退，下一端接管时继续恢复。

[用 v1 笔记验证迁移和恢复](../guide/migration.md)

### session.startHost()

```ts
session.startHost(host: {
  report(message: string): void | Promise<void>
  confirmUpgrade?(): void | Promise<void>
  read(path: string, body: string): Promise<Json>
  active(): boolean
}): Promise<void>
```

内置运行端已调用此方法。自行接入固定入口的宿主将收到的 `upgradeId` 传入 `openProduct`，在主窗口加载或本机接口开始监听后调用一次 `startHost`。如果需要报告上次回档，`report` 接收恢复提示，显示或记入日志后返回。`read` 将给出的相对路径和 JSON 正文作为 POST 请求发给当前运行端，返回成功响应的 `data`，请求失败时抛出错误。`active` 返回当前窗口或监听是否仍然可用。

有 `upgradeId` 时，核心将读回结果交给产品声明的 `upgrade.confirm`。自行切换程序并使用 `upgrading: true` 时，通过 `confirmUpgrade` 完成读回和确认。成功启动后台工作后，Promise 兑现为 `undefined`。启动失败时 Promise 拒绝，宿主应调用 `session.close(error)` 并退出。

## bindProductDirectory() {#bind-product-directory}

从 `@rain-noyau/core` 导入。适用于普通启动时直接打开当前程序、只在安装更新时调用 `launchProduct()` 的入口。

```ts
function bindProductDirectory(installation: string, directory: string): string
```

传入可写的安装目录和资料目录。首次调用会创建缺失的资料目录并绑定其实际路径，后续调用返回同一实际路径。两个目录互相包含、原资料目录丢失、路径不符或安装目录被占用时抛出错误。绑定只负责核对路径，运行端打开资料时仍需取得独占权。

## launchProduct() {#launch-product}

从 `@rain-noyau/core` 导入。在产品的固定入口调用，每次运行一个桌面 App 或独立 Server。[升级与回档示例](../guide/upgrade.md)

```ts
interface HostProduct extends ProductEntry {
  upgrade?: UpgradeDeclaration
}

interface UpgradeDeclaration {
  version: string
  timeoutMs: number
  read: { module: string; operation: string; input?: Json }
  confirm(actual: Json, previous: Json): boolean | Promise<boolean>
}

interface CandidateInfo {
  dataVersion: number
  timeoutMs: number
  startupTimeoutMs?: number
}

interface ProductLauncher {
  installation: string
  directory: string
  signal?: AbortSignal
  command(program: string, directory: string, upgradeId?: string): readonly [string, ...string[]]
  updateOnExit?(request: unknown): ProductLauncher['update']
  update?: {
    load(program: string, directory: string): ProductEntry & { upgrade: UpgradeDeclaration }
    inspect?(program: string, directory: string): Promise<CandidateInfo>
    download(cache: string): void | Promise<void>
    unpack(cache: string, candidate: string): void | Promise<void>
  }
}

function launchProduct(options: ProductLauncher): Promise<number>
```

- `installation` 是该产品独用、可写的安装目录。固定入口放在 `current` 外，当前程序放在 `current` 内。`.noyau-upgrade` 由框架管理，用户另存的安装包请放在这两个目录之外。
- `directory` 是与该安装目录配对的资料目录，二者不能互相包含。首次普通启动可以创建资料目录。后续启动使用同一实际路径。
- `signal` 用于前台停服。中止时，固定入口通过进程间通信向运行中的子进程发送 `{ stop: true }`，等待它退出，并停止拉起后续进程。子进程收到消息后应完成在途操作并退出。[支持升级的 Server 包](./server.md#commands)已处理这条消息。
- `command` 返回可执行文件及其参数。直接启动 Electron 或 Node.js 进程，保留与固定入口的进程间通信。把传入的实际程序目录、资料目录和可选的 `upgradeId` 交给程序。候选程序须将标识传给 [runDesktop()](./desktop.md#run-desktop) 或 [serve()](./server.md#serve)。正常启动与恢复旧程序时省略标识。
- 仅在用户要求升级时传入 `update`。`load` 分别从旧程序和候选程序目录加载共享产品入口，只读取声明。框架取得资料目录独占权，记录程序版本、实际目录、资料版本及读取结果。`download` 将安装包存入框架缓存，`unpack` 核对并将完整程序解包到候选目录。两个回调完成后框架切换程序。准备失败请抛出错误。
- 如果候选程序需要另一版运行时，请提供 `update.inspect`。此时 `load` 只加载旧程序。`inspect` 接收候选程序目录和原资料目录，使用候选运行时读取声明并返回资料版本（未声明迁移时为 1）和首次启动时限（毫秒）。需要迁移时，可用 `startupTimeoutMs` 单独限制从进程启动到开始迁移的等待时间，单位为毫秒。省略时不限制这段时间。桌面包使用 30 秒，迁移耗时不计入两段时限。
- `updateOnExit` 用于从运行中的 App 发起升级。设置后，子进程可用 `process.send({ update: request })` 请求升级。子进程以退出码 0 结束后，框架将最后一份请求传给回调。返回与 `update` 相同的配置即可开始升级，返回 `undefined` 则结束。异常退出会丢弃请求。使用[支持升级的桌面包](./desktop.md#desktop-update)时，直接调用产品工厂收到的 `update` 即可。
- `version` 是当前产品的程序版本。新旧版本须不同。`timeoutMs` 是新版首次启动的最长等待时间，取 1 至 2147483647 之间的整数毫秒。无需迁移时从候选进程启动起计时，需要迁移时从迁移完成起计时。
- `read` 指定本版产品在 `observable` 中声明的读取操作，省略的 `input` 按 `null` 处理。旧版读取结果作为 `previous`，新版从主窗口或本机接口取得的结果作为 `actual`。产品在 `confirm` 中按迁移规则核对两者，只有返回 `true` 才确认就绪。可以接受正常读到的空结果。读取出错请抛出错误。

返回的 Promise 在程序退出后兑现为退出码。切换或回退时，如果刚退出的程序仍占用目录，框架会短暂等待后重试。升级失败时，固定入口自动恢复并运行旧程序，返回恢复后程序的退出码。无法取得独占权、找不到原目录或无法安全恢复时，Promise 拒绝。程序和资料沿用同一条成功记录。已成功的升级在退出时清理旧程序和安装包缓存，清理中断后下次启动继续。

自行管理程序切换时，仍可向运行端传入 `confirmUpgrade` 回调。此时运行端要求在回调完成前通过主窗口或本机接口成功调用可订阅的读取操作。即使资料版本不变，确认期间也暂停业务写入和任务。该回调只管理本次会话的确认，固定入口的程序回档和超时处理使用上面的 `upgradeId`。

## 声明可订阅的读取操作

`ProductModule.observable?: readonly string[]` 列出本模块可供页面订阅的操作名。每个名称须已在 `operations` 中注册。选择只读取本模块已保存模型的操作，核心会用 `null` 调用它。模型写入提交或整份替换后，正在等待的订阅可以取得当前结果。[订阅 HTTP 请求](./http/modules.md#observe)

## 在一次调用中分步提交

需要访问外部服务，并在访问前后分别保存资料时，可以把方法注册到 `ProductModule.actions`。

```ts
type ActionContext = Pick<ModuleRuntime, 'signal' | 'transaction'>
type ModuleAction = (input: unknown, context: ActionContext) => Json | void | Promise<Json | void>
```

`actions` 是操作名到 `ModuleAction` 的映射，与同模块的 `operations` 共用名称空间。页面通过 POST 调用，后台任务通过 `call()` 调用。可订阅的读取方法应注册在 `operations` 中。

每次 `await context.transaction(use => …)` 单独提交一次，之后可在事务外等待外部回执。核心等本次操作发起的事务全部成功后才返回成功回执。如果后续步骤或事务失败，先前已提交的数据仍可查询。关闭资料目录时，核心中止 `signal` 并等待在途调用收尾。操作结束后，上下文失效。推送模块用这项能力先保存待确认记录，再将渠道的回执写回同一条记录。[推送渠道与调用方法](../extensions/push/api.md)

## 为模块提供后台运行函数

```ts
interface ModuleRuntime {
  readonly signal: AbortSignal
  transaction<T>(run: (use: UseModel) => T | Promise<T>): Promise<T>
  call(module: string, operation: string, input?: Json): Promise<Json | void>
}

interface ProductModule {
  // 其余字段见产品声明
  background?(runtime: ModuleRuntime): Promise<void>
}
```

扩展作者可通过可选的 `background` 声明后台工作。取得资料目录并完成宿主启动后，核心调用它一次。`transaction` 在本模块的模型上执行一次事务，返回提交后的结果。`call` 调用已注册的模块操作，默认输入为 `null`。页面与后台共用同一个事务队列。调用 `operations` 中的方法时，整个方法作为一次事务排队。调用 `actions` 中的方法时，每次 `transaction` 单独排队，等待外部服务期间其他操作仍可读写。请在事务外发起下一次调用。

关闭时，核心中止 `signal` 并停止受理新的业务调用。后台函数应等待已发起的工作结束，按需用 `transaction` 记录收尾状态，然后结束自己的 Promise。后台函数结束时，运行上下文失效。

产品需要按条件触发任务并跨端查询结果时，可直接注册 Tasks 模块。[安装与接入后台任务](../extensions/tasks/index.md)

### session.startBackground()

```ts
session.startBackground(): void
```

直接使用 `@rain-noyau/core` 的宿主通过 `openProduct(product, directory)` 取得会话。在产品可以受理业务操作时，调用 `session.startBackground()` 启动已注册的后台工作。它无参数，返回 `void`，重复调用只启动一次。退出时请等待 `session.close()` 完成。

内置桌面 App 会在主窗口加载产品页后调用此方法，独立 Server 会在开始监听后调用。

## createCacheCleanup() {#create-cache-cleanup}

从 `@rain-noyau/core` 导入。为产品模块创建一个清理操作，并在创建时指定哪些模型的全部记录都可以从保留的资料重建。

```ts
function createCacheCleanup(models: readonly Model[]): Operation
```

- `models` 是本模块已注册的缓存模型列表。请将唯一原图和可重建的缩略图存入不同的模型，只传入缩略图模型。
- 返回值是可注册到 `operations` 的操作。页面调用这个操作时无需传参，成功时 `data` 为删除的记录总数。列表为空或缓存已清空时返回 `0`。
- 一次清理在同一个事务中完成。如果某个模型没有注册到本模块，操作失败，此次删除全部回滚。清理范围由产品入口固定，资料目录中的其他文件也会保留。

例如，笔记列表可以缓存正文的前 40 个字符。下面的模块在第一次读取摘要时生成缓存，清理后再次读取会从保存的正文生成相同的摘要。产品使用这项功能只需接入核心和模型契约。

```js [notes.cjs]
const { createCacheCleanup } = require('@rain-noyau/core')
const { defineModel } = require('@rain-noyau/extension-contract')

const Note = defineModel('note', { body: '' })
const Preview = defineModel('preview', { note: '', text: '' })

module.exports = {
  id: 'notes',
  models: [Note, Preview],
  operations: {
    create(body, use) {
      return use(Note).create({ body }).$ref
    },
    preview(ref, use) {
      const previews = use(Preview)
      const [cached] = previews.get({ note: ref })
      if (cached) return cached.text
      const [note] = use(Note).get({ $ref: ref })
      if (!note) return null
      return previews.create({ note: ref, text: note.body.slice(0, 40) }).text
    },
    clearCache: createCacheCleanup([Preview]),
  },
}
```

将这个模块加入产品入口的 `modules`，在桌面或 Server 页面的前端代码中调用：

```js
import { callOperation } from '@rain-noyau/extension-contract/client'

const { data: ref } = await callOperation('notes', 'create', '今天拍了一张照片。')
console.log((await callOperation('notes', 'preview', ref)).data) // 今天拍了一张照片。
console.log((await callOperation('notes', 'clearCache')).data)   // 新资料目录返回 1
console.log((await callOperation('notes', 'preview', ref)).data) // 今天拍了一张照片。
```

## 为模块声明快照模型 {#snapshot-models}

业务操作通过 `use(model)` 读写本模块注册的模型。需要跨模块复制资料的扩展可以在 `ProductModule.snapshotModels` 中显式列出 `模块标识:模型名称`。这些模型必须已注册到同一个产品入口。

```ts
interface SnapshotRecord {
  model: string
  ref: string
  fields: Record<string, Json>
}

interface ModelSnapshot {
  read(model: string): Iterable<SnapshotRecord>
  restoreIntoEmpty(): (record: SnapshotRecord) => void
  replaceAll(): (record: SnapshotRecord) => void
}
```

核心调用模块操作时，通过第三个参数提供当前事务的 `ModelSnapshot`。`read()` 按批次迭代所声明模型的记录，每条包含字段及原始引用。`restoreIntoEmpty()` 检查资料目录为空，返回一个逐条写入的函数。写入时保留原始引用，使用模型默认值补齐省略的字段。模块操作成功后一起提交，操作抛错时一起回滚。操作结束后，快照接口随事务失效。

在用户确认整份替换后可以调用 `replaceAll()`。每次模块操作仅可调用一次。它返回逐条写入新资料的函数，先前取得的集合、已开始读取的快照迭代器和写入函数随即失效。需要继续读取或写入时，请重新取得集合或迭代器。

当前操作成功时，核心发布整份新资料，同时移除旧资料目录中的其他内容。任一记录无效而导致操作抛错时，核心丢弃暂存资料。运行端在完成切换前强制退出时，下次打开目录会先恢复，再受理操作。

接入手动导出时，`createTransferModule()` 会从产品提供的字段规则生成这份模型声明。[Transfer 方法与模块操作](../extensions/transfer/api.md)

[局域网访问与验证前端](../guide/lan-access.md)
