# 产品入口与业务模块 {#产品声明}

用 `ProductEntry` 指定页面和模块，用 `ProductModule` 定义每个模块的操作。第一次写模块，可以先看[从页面调用业务模块](../guide/product-entry.md)。

## ProductEntry {#product-entry}

从 `@rain-noyau/extension-contract` 导入此类型。桌面 App 和独立 Server 接收相同结构的产品入口。

```ts
interface ProductEntry {
  page: string
  verificationPage?: string
  modules: readonly ProductModule[]
  managementAccess?: Readonly<Record<string, Readonly<Record<string, ManagementAccess>>>>
  maxDraftBytes?: number
  migration?: {
    version: number
    additionalBytes?: number
    steps?: Readonly<Record<number, MigrationStep>>
    validate(directory: string): undefined
  }
}
```

| 字段 | 用途 |
| --- | --- |
| `page` | 包含 `index.html` 的前端构建目录。两端都从这里加载页面。 |
| `verificationPage` | 可选。独立 Server 在局域网访客通过验证前提供的独立前端构建目录，包含 `index.html` 和验证所用的静态资源。省略时，未验证访客访问产品返回 403。桌面 App 仅使用 `page`。 |
| `modules` | 要注册的业务模块列表。`system` 是内置模块的保留标识。每个业务模块使用唯一的 `id`，页面用这个标识调用它的操作。 |
| `managementAccess` | 按模块标识、操作名指定[管理操作的调用范围](#management-access)。未授权的管理操作仅供后台使用。 |
| `maxDraftBytes` | 单次业务模块请求正文的字节数上限，须为正的安全整数。默认值为 1,048,576（1 MiB），超限请求返回 HTTP 413。 |
| `migration` | [资料迁移声明](./session.md#migration)。省略时使用 v1。每一步的签名见 [MigrationStep](./session.md#migration-models)。 |

## ProductModule {#product-module}

从 `@rain-noyau/extension-contract` 导入。每个模块声明自己的模型和可调用操作，将它加入 `ProductEntry.modules` 后生效。

```ts
interface ProductModule {
  id: string
  requires?: readonly string[]
  models?: readonly Model[]
  operations: Readonly<Record<string, Operation>>
  actions?: Readonly<Record<string, ModuleAction>>
  management?: readonly string[]
  observable?: readonly string[]
  observableInputs?: readonly string[]
  background?(runtime: ModuleRuntime): Promise<void>
  snapshotModels?: readonly string[]
  allowEmptyImport?: boolean
  attachmentFields?: Readonly<Record<string, readonly string[]>>
  verifyAttachment?(digest: string, content: string): void
  previewCredentials?(entries: unknown): string[]
  prepareCredentials?(entries: unknown, use: UseModel): Promise<CredentialRestore>
  exportCredentials?(refs: string[], use: UseModel): Promise<CredentialEntry[]>
  previewRestore?(record: SnapshotRecord, converted?: boolean): RestoreEffect | undefined
  afterRestore?(use: UseModel): void | Promise<void>
  scheduleRestoredPlans?(use: UseModel): undefined
  registerPush?(input: Json, use: UseModel, runId?: string): Json
}
```

| 字段 | 说明 |
| --- | --- |
| `id` | 产品内唯一的模块标识，可用 `name` 或 `@scope/name` 格式。使用小写字母、数字、点、下划线和连字符，各名称部分以字母或数字开头。`system` 保留给内置模块。 |
| `requires` | 当前模块依赖的模块标识。启动时检查这些模块是否已注册。 |
| `models` | 当前模块可读写的模型，省略时为空。参阅[模型与集合](./models.md)。 |
| `operations` | 操作名到处理函数的映射。每次调用作为一个事务执行，没有普通操作时传 `{}`。 |
| `actions` | 需要[分步提交](./module-runtime.md#module-actions)的操作。操作名不能与 `operations` 中的名称重复。 |
| `management` | 列出 `operations` 或 `actions` 中需要逐项授权的管理操作名。未列入的操作沿用普通业务操作的访问规则。 |
| `observable` | 可供页面[订阅](#声明可订阅的读取操作)的读取操作名。 |
| `observableInputs` | 订阅时可传入 JSON 参数的操作名，须同时列入 `observable`。 |
| `background` | 宿主就绪后启动的[后台运行函数](./module-runtime.md#module-background)。 |
| `snapshotModels` | 需要通过[快照接口](./module-runtime.md#snapshot-models)访问的模型标识，用于跨模块导入导出等场景。 |
| `allowEmptyImport` | 仅供 `transfer` 模块保留[普通包导入空目录](../extensions/transfer/api.md#import)的原访问范围。未启用预览和凭据迁移时由扩展设为 `true`。整份替换仍检查 `transfer.import` 权限。 |
| `attachmentFields` | 由 [Attachments](../extensions/attachments/api.md) 声明哪些模型字段引用附件。 |
| `verifyAttachment` | 由 `attachments` 模块提供，校验原件的 SHA-256 摘要和 Base64 内容。成功返回 `undefined`，校验失败抛出错误。 |
| `previewCredentials` | 由 `credentials` 模块校验解密后的条目 `entries`，返回凭据引用列表，不改动凭据库。 |
| `prepareCredentials` | 接收同一格式的 `entries` 和凭据模块的集合入口 `use`，校验目标密钥并登记引用，异步返回待提交的加密条目及目标文件。 |
| `exportCredentials` | 根据所选引用 `refs` 和本模块的 `use` 核对导出范围，异步返回对应的明文凭据条目，仅用于[加密迁移](./module-runtime.md#credential-transfer)。 |
| `previewRestore` | 按本模块的[恢复规则](./module-runtime.md#after-restore)说明一条快照记录的影响，无需访问资料目录。 |
| `afterRestore` | [备份恢复时整理本模块的记录](./module-runtime.md#after-restore)。 |
| `scheduleRestoredPlans` | 仅供 `tasks` 模块在[整理结束后](./module-runtime.md#after-restore)同步排定下次执行时间。 |
| `registerPush` | 由 `push` 模块接收登记参数，通过自己的 `use` 写入并返回记录。任务调用业务操作时，宿主另传任务标识 `runId`。业务模块仍调用 [registerPush(use, input)](../extensions/push/api.md#register-push)。 |

首次编写业务模块时，通常只需 `id`、`models` 和 `operations`。操作名以字母或数字开头，后续可用字母、数字、点、下划线和连字符。

## 管理操作的调用范围 {#management-access}

从 `@rain-noyau/extension-contract` 导入 `ManagementAccess`。

```ts
type ManagementAccess = 'background' | 'local' | 'guest'
```

用 `managementAccess[模块标识][操作名]` 为 `management` 中列出的操作逐项授权。

| 范围 | [后台调用](./module-runtime.md#module-background) | 桌面 App 和 Server 本机入口 | 获准访问的局域网访客 |
| --- | --- | --- | --- |
| 省略或 `'background'` | 允许 | 拒绝 | 拒绝 |
| `'local'` | 允许 | 允许 | 拒绝 |
| `'guest'` | 允许 | 允许 | 允许 |

模块标记了未注册的操作、产品授权了未标记的操作或范围值无效时，启动失败，错误消息包含模块标识和操作名。使用可选扩展时，请在注册扩展时一并提供它的授权。

`'guest'` 沿用当前的[局域网访问设置](./system-access.md)，不会开启共享或跳过临时 key 校验。局域网访问管理仍限独立 Server 本机入口。普通业务操作和普通导出的权限不变。[手动检查示例](../examples/management.md)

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
| `snapshot` | 已声明快照模型时使用的[快照接口](./module-runtime.md#snapshot-models)。普通业务读写使用 `use` 即可。 |

返回值作为成功响应的 `data`，无返回值时为 `null`。调用期间的所有模型修改一起提交，成功回执在提交后返回。抛出错误会回滚本次修改。抛出 `InvalidDraft` 时向调用方返回 HTTP 400 和错误消息。

不要将 `use` 或取得的集合保存到操作之外，当前事务结束后它们会失效。需要等待外部服务并分别记录等待前后的状态时，使用 [actions](./module-runtime.md#module-actions)。

## 声明可订阅的读取操作

`ProductModule.observable` 列出本模块可供页面订阅的操作名。每个名称须已在 `operations` 中注册。选择只读取本模块已保存模型的操作，核心默认用 `null` 调用它。模型写入提交或整份替换后，正在等待的订阅可以取得当前结果。

如需按标识订阅一条记录，把该读取操作同时列入 `observableInputs`。例如 Tasks 声明 `observable: ['list', 'detail']` 和 `observableInputs: ['detail']`，允许页面在订阅详情时传入 `{ id }`。读取操作仍需校验输入，宿主会先按 `management` 的声明检查访问权限。[客户端方法](./client.md#watch-operation) · [订阅 HTTP 请求](./http/modules.md#observe)

## 相关 API

| 需要做什么 | 查看接口 |
| --- | --- |
| <span id="在一次调用中分步提交"></span>在一次请求中分步保存 | [ModuleAction](./module-runtime.md#module-actions) |
| <span id="为模块提供后台运行函数"></span>执行后台工作 | [ModuleRuntime](./module-runtime.md#module-background) |
| <span id="create-cache-cleanup"></span>清理可重建缓存 | [createCacheCleanup()](./module-runtime.md#create-cache-cleanup) |
| <span id="snapshot-models"></span>跨模块导入导出 | [ModelSnapshot](./module-runtime.md#snapshot-models) |
| <span id="migration"></span><span id="openproduct"></span>迁移或恢复资料 | [migration](./session.md#migration) · [openProduct()](./session.md#open-product) |
| <span id="session-starthost"></span><span id="session-startbackground"></span>启动运行端和后台工作 | [startHost()](./session.md#start-host) · [startBackground()](./session.md#start-background) |
| <span id="bind-product-directory"></span>绑定安装目录和资料目录 | [bindProductDirectory()](./launcher.md#bind-product-directory) |
| <span id="launch-product"></span>切换程序并确认升级 | [launchProduct()](./launcher.md#launch-product) |
