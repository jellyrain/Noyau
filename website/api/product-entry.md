# 产品声明

## ProductEntry {#product-entry}

从 `@rain-noyau/extension-contract` 导入此类型。桌面 App 和独立 Server 接收相同结构的产品入口。

```ts
interface ProductEntry {
  page: string
  verificationPage?: string
  modules: readonly ProductModule[]
  maxDraftBytes?: number
}
```

| 字段 | 用途 |
| --- | --- |
| `page` | 包含 `index.html` 的前端构建目录。两端都从这里加载页面。 |
| `verificationPage` | 可选。独立 Server 在局域网访客通过验证前提供的独立前端构建目录，包含 `index.html` 和验证所用的静态资源。省略时，未验证访客访问产品返回 403。桌面 App 仅使用 `page`。 |
| `modules` | 要注册的业务模块列表。`system` 是内置模块的保留标识。每个业务模块使用唯一的 `id`，页面用这个标识调用它的操作。 |
| `maxDraftBytes` | 单次业务模块请求正文的字节数上限，须为正的安全整数。默认值为 1,048,576（1 MiB），超限请求返回 HTTP 413。 |

[接入页面与业务模块](../guide/product-entry.md)

## ProductModule {#product-module}

从 `@rain-noyau/extension-contract` 导入。每个模块声明自己的模型和可调用操作，将它加入 `ProductEntry.modules` 后生效。

```ts
interface ProductModule {
  id: string
  requires?: readonly string[]
  models?: readonly Model[]
  operations: Readonly<Record<string, Operation>>
  actions?: Readonly<Record<string, ModuleAction>>
  observable?: readonly string[]
  background?(runtime: ModuleRuntime): Promise<void>
  snapshotModels?: readonly string[]
}
```

| 字段 | 说明 |
| --- | --- |
| `id` | 产品内唯一的模块标识，例如 `notes` 或 `@example/notes`。使用小写字母、数字、点、下划线和连字符，各名称部分以字母或数字开头。`system` 保留给内置模块。 |
| `requires` | 当前模块依赖的模块标识。启动时检查这些模块是否已注册。 |
| `models` | 当前模块可读写的模型，省略时为空。参阅[模型与集合](./models.md)。 |
| `operations` | 操作名到处理函数的映射。每次调用作为一个事务执行，没有普通操作时传 `{}`。 |
| `actions` | 需要[分步提交](#module-actions)的操作。与 `operations` 共用操作名。 |
| `observable` | 可供页面[订阅](#observable-operations)的读取操作名。 |
| `background` | 宿主就绪后启动的[后台运行函数](#module-background)。 |
| `snapshotModels` | 需要通过[快照接口](#snapshot-models)访问的模型标识，用于跨模块导入导出等场景。 |

首次编写业务模块时，通常只需 `id`、`models` 和 `operations`。操作名以字母或数字开头，后续可用字母、数字、点、下划线和连字符。

## Operation {#operation}

```ts
type Operation = (
  input: unknown,
  use: UseModel,
  snapshot?: ModelSnapshot,
) => Json | void | Promise<Json | void>
```

| 参数 | 说明 |
| --- | --- |
| `input` | 调用方传入的 JSON 值。使用客户端且省略输入时为 `null`，操作应自行校验业务字段。 |
| `use` | 通过 `use(model)` 取得本模块的[集合](./models.md#use-model)。 |
| `snapshot` | 已声明快照模型时使用的[快照接口](#snapshot-models)。普通业务读写使用 `use` 即可。 |

返回值作为成功响应的 `data`；无返回值时为 `null`。调用期间的所有模型修改一起提交，成功回执在提交后返回。抛出错误会回滚本次修改；抛出 `InvalidDraft` 时向调用方返回 HTTP 400 和错误消息。

不要将 `use` 或取得的集合保存到操作之外，当前事务结束后它们会失效。需要等待外部服务并分别记录等待前后的状态时，使用下面的 `actions`。

## 声明可订阅的读取操作 {#observable-operations}

`ProductModule.observable?: readonly string[]` 列出本模块可供页面订阅的操作名。每个名称须已在 `operations` 中注册。选择只读取本模块已保存模型的操作，核心会用 `null` 调用它。模型写入提交或整份替换后，正在等待的订阅可以取得当前结果。[订阅 HTTP 请求](./http/modules.md#observe)

## 在一次调用中分步提交 {#module-actions}

需要访问外部服务，并在访问前后分别保存资料时，可以把方法注册到 `ProductModule.actions`。

```ts
type ActionContext = Pick<ModuleRuntime, 'signal' | 'transaction'>
type ModuleAction = (input: unknown, context: ActionContext) => Json | void | Promise<Json | void>
```

`actions` 是操作名到 `ModuleAction` 的映射，与同模块的 `operations` 共用名称空间。页面通过 POST 调用，后台任务通过 `call()` 调用。可订阅的读取方法应注册在 `operations` 中。

每次 `await context.transaction(use => …)` 单独提交一次，之后可在事务外等待外部回执。核心等本次操作发起的事务全部成功后才返回成功回执。如果后续步骤或事务失败，先前已提交的数据仍可查询。关闭资料目录时，核心中止 `signal` 并等待在途调用收尾。操作结束后，上下文失效。推送模块用这项能力先保存待确认记录，再将渠道的回执写回同一条记录。[推送渠道与调用方法](../extensions/push/api.md)

## 为模块提供后台运行函数 {#module-background}

```ts
interface ModuleRuntime {
  readonly signal: AbortSignal
  transaction<T>(run: (use: UseModel) => T | Promise<T>): Promise<T>
  call(module: string, operation: string, input?: Json): Promise<Json | void>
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
