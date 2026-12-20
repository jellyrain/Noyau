# 模块运行与快照

在[业务模块](./product-entry.md#product-module)中使用以下接口。普通读写只需 [operations](./product-entry.md#operation) 和[模型集合](./models.md)。需要分步提交、在后台工作或跨模块复制时，再使用本页的接口。

## 分步提交 · ModuleAction {#module-actions}

需要访问外部服务，并在访问前后分别保存资料时，可以把方法注册到 `ProductModule.actions`。

```ts
type ActionContext = Pick<ModuleRuntime, 'directory' | 'signal' | 'transaction'> & {
  readonly host?: 'desktop' | 'server'
  readonly page?: string
  readonly verificationPage?: string
  readDiagnostics?(input: unknown): Promise<Record<string, Json>>
  canUpdateInPlace?(product: string, version: string): boolean
}
type ModuleAction = (input: unknown, context: ActionContext) => Json | void | Promise<Json | void>
```

`actions` 是操作名到 `ModuleAction` 的映射，与同模块的 `operations` 共用名称空间。页面通过 POST 调用，后台任务通过 `call()` 调用。可订阅的读取方法应注册在 `operations` 中。

`context.host` 由宿主指定。桌面 App 提供 `'desktop'`，独立 Server 提供 `'server'`。没有提供时为 `undefined`，此时[自定义设置](../extensions/settings/api.md)拒绝读写只适用于某个运行端的项。

`context.page` 和 `context.verificationPage` 分别对应产品入口声明的产品页面和验证前端目录。写入[本机日志](../extensions/logs/index.md)等私有文件时，应避开这些目录。

宿主只向 [diagnostics.export](../extensions/diagnostics/api.md#export) 提供 `context.readDiagnostics(query)`。传入一次计划或任务的查询参数，异步返回脱敏的 `plans`、`task` 和 `messages`。其他操作无法通过该方法读取跨模块历史。

`context.canUpdateInPlace?.(product, version)` 询问运行端能否通过原入口升级指定产品的当前版本。宿主未提供此方法时，按不支持处理。[独立 Server 的更新能力](../extensions/updates/api.md#模块操作)

每次 `await context.transaction(use => …)` 单独提交一次，之后可在事务外等待外部回执。核心等本次操作发起的事务全部成功后才返回成功回执。如果后续步骤或事务失败，先前已提交的数据仍可查询。关闭资料目录时，核心中止 `signal` 并等待在途调用收尾。操作结束后，上下文失效。推送模块用这项能力先保存待确认记录，再将渠道的回执写回同一条记录。[推送渠道与调用方法](../extensions/push/api.md)

## 后台运行 · ModuleRuntime {#module-background}

```ts
interface ModuleRuntime {
  readonly directory: string
  readonly signal: AbortSignal
  readonly shutdownSignal?: AbortSignal
  changes(): AsyncIterable<void>
  transaction<T>(run: (use: UseModel) => T | Promise<T>): Promise<T>
  call(module: string, operation: string, input?: Json, runId?: string): Promise<Json | void>
}

interface ProductModule {
  background?(runtime: ModuleRuntime): Promise<void>
}
```

在[业务模块](./product-entry.md#product-module)中用 `background` 声明后台工作。运行端取得资料目录并完成启动后，核心调用这个函数。确认[整份恢复](../extensions/transfer/api.md#preview)时，后台函数需要停止接收新工作，等已开始的写入和发送结束后返回。成功或失败后，原先运行中的后台函数都会重新启动。

| 成员 | 用途 |
| --- | --- |
| `directory` | 当前独占的资料目录的真实绝对路径。`actions` 也可以通过 `context.directory` 检查下载等外部文件是否与资料分开存放。 |
| `signal` | 资料目录开始关闭或准备整份恢复时中止，用于停止定时器、订阅和新工作。 |
| `shutdownSignal` | 仅在资料目录关闭时中止。将 `runtime.shutdownSignal ?? runtime.signal` 传给需要在整份恢复前等到回执的在途请求。 |
| `changes()` | 无参数，返回异步可迭代对象。首次迭代立即继续，随后在本模块写入提交或整份替换后继续，关闭时结束。多次提交可能合并为一次通知，收到通知后应重新读取当前资料。 |
| `transaction(run)` | 在本模块的模型上执行一次事务。回调接收 [use](./models.md#use-model)，Promise 在提交后兑现为回调结果。 |
| `call(module, operation, input?, runId?)` | 调用已注册的模块操作，默认输入为 `null`，返回操作结果。可调用[仅限后台的管理操作](./product-entry.md#management-access)。请在事务外调用。确认整份恢复后，新的调用会被拒绝。在途工作仍可用 `transaction` 保存结果。 |

第四个参数 `runId` 供 `tasks` 模块传递[可靠推送的来源](../extensions/push/api.md#source)，其他模块传入时宿主会忽略它。产品任务直接使用收到的三参数 `call`。如需包装 `tasks` 模块的 `runtime.call`，请转发全部参数以保留来源。

循环内部提交的写入也会触发下一次通知。[示例 · 在后台监听进度](../examples/runtime.md#watch)

页面与后台共用同一个事务队列。`operations` 中的整个方法作为一次事务排队。`actions` 中的每次 `transaction` 单独排队，等待外部服务期间其他操作仍可读写。

关闭时，核心中止 `signal` 并停止受理新的业务调用。后台函数应等待已发起的工作结束，按需用 `transaction` 记录收尾状态，然后结束自己的 Promise。后台函数结束时，运行上下文失效。

产品需要按条件触发任务并跨端查询结果时，可直接注册 Tasks 模块。[安装与接入后台任务](../extensions/tasks/index.md)

## createCacheCleanup() {#create-cache-cleanup}

从 `@rain-noyau/core` 导入。为产品模块创建一个清理操作，并在创建时指定哪些模型的全部记录都可以从保留的资料重建。要按文件类别查看占用、设置容量并保护正在读取的文件，可接入 [Cache 扩展](../extensions/cache/index.md)。

```ts
function createCacheCleanup(models: readonly Model[]): Operation
```

- `models` 是本模块已注册的缓存模型列表。请将唯一原图和可重建的缩略图存入不同的模型，只传入缩略图模型。
- 返回值是可注册到 `operations` 的操作。页面调用这个操作时无需传参，成功时 `data` 为删除的记录总数。列表为空或缓存已清空时返回 `0`。
- 一次清理在同一个事务中完成。如果某个模型没有注册到本模块，操作失败，此次删除全部回滚。清理范围由产品入口固定，资料目录中的其他文件也会保留。

[示例 · 清理并重新生成笔记摘要](../examples/runtime.md#清理并重新生成笔记摘要)

## 跨模块快照 · ModelSnapshot {#snapshot-models}

业务操作通过 `use(model)` 读写本模块注册的模型。需要跨模块复制资料的扩展可以在 `ProductModule.snapshotModels` 中显式列出 `模块标识:模型名称`。这些模型必须已注册到同一个产品入口。

```ts
interface SnapshotRecord {
  model: string
  ref: string
  fields: Record<string, Json>
}

type RestoreEffect = 'skipTask' | 'skipMessage' | 'reschedulePlan' | { credentialRef: string }

interface ModelSnapshot {
  selectedFile?: string | null
  previewRestore?(record: SnapshotRecord, converted?: boolean): RestoreEffect | undefined
  validateReplacement?(records: Iterable<SnapshotRecord>): void
  previewReplacement?(file: string, version: string): {
    token: string, models: Record<string, number>, files: string[]
  }
  cancelReplacement?(token: string): void
  confirmReplacement?(token: string, recheck?: (file: string, version: string) => void): {
    file: string, version: string
  }
  withAttachments?(records: Iterable<SnapshotRecord>): Iterable<SnapshotRecord>
  previewCredentials?(entries: unknown): string[]
  restoreCredentials?(entries: unknown): Promise<void>
  exportCredentials?(refs: string[]): Promise<CredentialEntry[]>
  keyFields(model: string): readonly string[]
  read(model: string): Iterable<SnapshotRecord>
  restoreIntoEmpty(): (record: SnapshotRecord) => void
  replaceAll(): (record: SnapshotRecord) => void
}
```

核心调用模块操作时，通过第三个参数提供当前事务的 `ModelSnapshot`。`keyFields(model)` 接收已声明的 `模块标识:模型名称`，返回各组业务唯一键包含的字段名，重复字段只列一次。没有业务唯一键时返回空数组。

`read()` 按批次迭代所声明模型的记录，每条包含字段及原始引用。`restoreIntoEmpty()` 检查资料目录为空，返回一个逐条写入的函数。写入时保留原始引用，各组业务唯一键字段均须提供，其他省略的字段用模型默认值补齐。缺少键字段或发生键冲突时抛出 `InvalidDraft`。模块操作成功后一起提交，操作抛错时一起回滚。操作结束后，快照接口随事务失效。

同时注册附件模块和 Transfer 时，核心为 Transfer 提供 `withAttachments(records)`。它接收已按标记筛选的快照记录，依次返回这些记录和校验、去重后的原件记录。业务模块只需[声明引用字段及其导出标记](../extensions/transfer/index.md#attachments)。

核心为获准预览的 Transfer 操作提供 `validateReplacement(records)`。[跨资料版本转换](../extensions/transfer/api.md#conversion)后，传入待导入的全部记录和附件原件。该方法在独立内存数据库中按当前模型校验记录及附件，成功返回 `undefined`，资料错误抛出 `InvalidDraft`。预览不会执行恢复回调或影响当前集合。

启用预览后，核心为 Transfer 的对应管理操作分别提供预览、取消和确认方法。桌面端的 `selectedFile` 是宿主选中的文件，取消时为 `null`。独立 Server 省略该字段。`previewReplacement` 关联选定的文件和版本，返回一次性标识、目标模型计数及将移除的其他文件和目录名。`cancelReplacement` 使标识失效。`confirmReplacement` 核对目标资料版本并取回文件和预览时的版本。页面通过 [Transfer 模块操作](../extensions/transfer/api.md#preview) 调用，不会得到宿主文件路径。

`confirmReplacement(token, recheck?)` 的可选回调在恢复回调结束、提交替换之前同步执行，接收预览时的文件路径和版本。Transfer 用它检查整理记录期间文件是否被替换。回调抛错时，核心丢弃暂存资料。

在用户确认整份替换后可以调用 `replaceAll()`。每次模块操作仅可调用一次。它返回逐条写入新资料的函数，先前取得的集合、已开始读取的快照迭代器和写入函数随即失效。需要继续读取或写入时，请重新取得集合或迭代器。

当前操作成功时，核心发布整份新资料，同时移除旧资料目录中的其他内容。任一记录无效而导致操作抛错时，核心丢弃暂存资料。运行端在完成切换前强制退出时，下次打开目录会先恢复，再受理操作。

接入手动导出时，`createTransferModule()` 会从产品提供的字段规则生成这份模型声明。[Transfer 方法与模块操作](../extensions/transfer/api.md)

### 加密迁移凭据 {#credential-transfer}

在产品入口注册 [Credentials](../extensions/credentials/api.md) 并为 [Transfer](../extensions/transfer/api.md#export-credentials) 开启 `credentials: true`。以下接口用于扩展在宿主中协作。页面调用 `transfer.exportCredentials` 后只能收到导出的对象数量。

```ts
interface CredentialEntry {
  ref: string
  value: string
}

interface CredentialRestore {
  file: string
  entries: {
    ref: string
    nonce: Uint8Array
    ciphertext: Uint8Array
    tag: Uint8Array
  }[]
}

interface ProductModule {
  previewCredentials?(entries: unknown): string[]
  prepareCredentials?(entries: unknown, use: UseModel): Promise<CredentialRestore>
  exportCredentials?(refs: string[], use: UseModel): Promise<CredentialEntry[]>
}
```

核心将下列快照方法分别提供给对应的 Transfer 管理操作，操作结束后失效。只有 `credentials` 模块可以提供对应的实现，`use` 只允许访问凭据模块的模型。

| 操作 | 快照方法与模块实现 |
| --- | --- |
| `exportCredentials` | `snapshot.exportCredentials(refs)` 调用模块的 `exportCredentials(refs, use)`。`refs` 是用户选中的引用数组。两者都异步返回 `CredentialEntry[]`，每项含引用和明文值，只能交给加密写包流程。未登记、不可导出或本机不可用时拒绝导出。 |
| `preview` | `snapshot.previewCredentials(entries)` 调用模块的 `previewCredentials(entries)`。两者都接收解密后的原始条目，校验后只返回引用数组，不写入资料或凭据库。 |
| `import` | `snapshot.restoreCredentials(entries)` 在整份恢复时调用模块的 `prepareCredentials(entries, use)`。后者登记引用并用目标密钥重新加密，异步返回 `CredentialRestore`。`file` 是资料目录外的目标凭据库文件，`entries` 包含引用、随机数、密文和认证标签。核心暂存结果，快照方法完成时返回 `undefined`，凭据随整份资料一起生效。 |

预览和导入都要求 `entries` 是非空的 `CredentialEntry` 数组。引用和值须为含非空白字符的有效 Unicode 文本。引用不能重复或含 U+0000。无效时抛出 `InvalidDraft`。不要把明文值、加密条目或本机路径写入页面响应、日志和错误提示。

## 备份恢复后整理记录 · afterRestore {#after-restore}

```ts
interface ProductModule {
  previewRestore?(record: SnapshotRecord, converted?: boolean): RestoreEffect | undefined
  afterRestore?(use: UseModel): void | Promise<void>
  scheduleRestoredPlans?(use: UseModel): undefined
}
```

预览时，Transfer 通过 `snapshot.previewRestore(record, converted)` 将快照记录交给声明该模型的模块。跨资料版本转换后，`converted` 为 `true`，模块可以检查转换结果是否包含运行所需的字段，缺失时抛出 `InvalidDraft`。同版本预览省略该参数。

模块的 `previewRestore` 同步返回该记录的恢复影响。任务和推送模块用 `skipTask`、`skipMessage` 标出不会重跑的工作，用 `reschedulePlan` 标出要重新排期的计划。凭据模块返回 `{ credentialRef }`，只提供引用。无需提示时返回 `undefined`，省略此方法也有相同效果。预览只读，不执行恢复。

通过快照导入空目录或整份替换时，核心会等全部记录写入，再依次调用本次有记录导入的各模块的 `afterRestore`。参数 `use` 只能访问本模块的模型。全部回调和资料校验完成后，若导入了任务模块的记录，核心会在提交前同步调用 `tasks` 模块的 `scheduleRestoredPlans(use)`。它用本模块的集合和此时的时钟统一排定下次执行时间，返回 `undefined`。任一步抛出错误或异步回调返回被拒绝的 Promise 会撤销整次恢复。请只在这里整理资料，避免发起无法撤销的外部请求。

[示例 · 恢复时跳过旧任务](../examples/runtime.md#restore)
