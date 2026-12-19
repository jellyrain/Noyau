# 资料迁移与会话

[桌面 App](./desktop.md#run-desktop) 和[独立 Server](./server.md#serve) 会自动打开和关闭会话。产品只需在[产品入口](./product-entry.md#product-entry)上声明 `migration`。自行实现运行端时，才需要管理 `ProductSession`。

## migration {#migration}

`migration.version` 是目标资料版本，须为正的安全整数。空资料目录直接以目标版本初始化。已有资料且尚无版本记录的目录从 v1 开始。

`steps[n](directory, use)` 把 v`n` 升到 v`n + 1`。核心在执行第一步前核对整条路径，并逐字节读取整份资料和迁移副本以比对摘要。保护范围包括未注册模块的记录、附件、设置、未分类文件及缓存。迁移前会拒绝无法隔离的链接（包括绝对链接、指向目录外的链接）和无法复制的文件。

如果步骤会扩充资料或生成临时文件，用 `additionalBytes` 声明执行整条路径时所需的额外峰值空间，单位为字节，须为非负的安全整数，默认值为 `0`。核心将这项预算加上完整副本的占用量，剩余空间不足时会在第一步前报告失败。

步骤只能改动传入的副本目录。安装完成后，核心将实际资料目录传给 `validate(directory)`。在这里用产品的目标格式读回正文和关联的附件，校验失败时抛出错误。两种回调都同步完成，返回 `undefined`。目标资料通过校验并成功打开后，单独迁移才清理保护点。

### 读写迁移副本中的模型 {#migration-models}

```ts
type MigrationCollection<F extends ModelFields> =
  Pick<Collection<F>, 'get' | 'count' | 'update' | 'remove'>

type MigrationStep = (
  directory: string,
  use: <F extends ModelFields>(moduleId: string, model: Model<F>) => MigrationCollection<F>
) => undefined
```

从 `@rain-noyau/extension-contract` 导入这两个类型。每个步骤的第二个参数 `use(moduleId, model)` 接收模块标识和该步开始时的模型声明，返回仅在这一步可用的[模型集合](./models.md)。同一步内访问同一模型请复用同一个声明。只处理文件时可以省略第二个参数。

`get`、`count`、`update`、`remove` 同步操作迁移副本。已有的业务唯一键在迁移步骤中仍然有效。所有步骤和校验完成后，核心按目标模型声明启用新约束。残留重复记录会触发 `MigrationRecoveryError`，恢复到第一步前的资料版本。[按观看进度处理历史重复记录](../examples/migration.md#unique-keys)

## openProduct() {#open-product}

```ts
function openProduct(product: HostProduct, directory: string, options?: MigrationOptions & {
  host?: 'desktop' | 'server'
  selectImportFile?(): Promise<string | null>
}): ProductSession

interface MigrationOptions {
  portable?: PortableOptions
  retryMigration?: boolean
  upgrading?: boolean
  upgradeId?: string
}
```

从 `@rain-noyau/core` 导入。参数依次为共享产品入口、资料目录和本次打开的选项。返回独占资料目录的 `ProductSession`。目录正被占用时抛出 `DataDirectoryInUseError`。

| 选项 | 何时传入 |
| --- | --- |
| `host` | 自行实现宿主时，传入 `'desktop'` 或 `'server'`，供模块通过 `context.host` 区分运行端。`runDesktop()` 和 `serve()` 自动传入。省略时只能访问[自定义设置](../extensions/settings/api.md)中的随资料设置和两端共用的本机设置，[诊断包](../extensions/diagnostics/api.md)中的 `environment.host` 为 `null`。 |
| `portable` | 在便携目录首次打开时传入，记录实际路径。也可在这里提供[用户选择](#portable)回调。 |
| `retryMigration` | 迁移失败并恢复后，用户明确选择重试时传入 `true`。 |
| `upgradeId` | 由[固定入口](./launcher.md#launch-product)启动候选程序时，将收到的标识原样传入。 |
| `upgrading` | 自行切换程序并管理升级确认时传入 `true`。 |
| `selectImportFile` | 自行实现桌面宿主时，在授权的 [Transfer 预览](../extensions/transfer/api.md#preview)请求中打开原生文件选择器，返回所选文件路径或 `null` 表示取消。`runDesktop()` 已提供。省略时读取产品指定的文件。 |

### 确认便携目录的位置 {#portable}

```ts
interface PortableOptions {
  choose?(change: {
    previous: string
    directory: string
    paused: boolean
  }): 'original' | 'copy' | 'resume' | undefined
}
```

`PortableOptions` 从 `@rain-noyau/core` 导入。使用[便携发布包](../guide/desktop-package.md#portable)时，由桌面入口显示对话框。自行实现入口时，首次启动传入 `portable: {}` 即可记录路径。之后即使另一端省略该选项，仍会核对实际路径并遵守暂停状态。

`choose` 在取得资料目录独占权后同步调用。只接受当前用户的明确选择。不要从网页请求中读取选择，也不要在入口中固定返回 `'original'`。

- `previous` 是上次确认的实际路径，`directory` 是本次打开的实际路径。两者不同时，返回 `'original'` 表示延续进度，返回 `'copy'` 表示将这里作为独立副本并暂停后台工作。若 `paused` 为 `true`，当前目录原已暂停，移动后仍会暂停。
- 路径相同且 `paused` 为 `true` 时，返回 `'resume'` 才会恢复后台工作，可能补跑任务并投递先前的待发消息。其他情况不会调用回调。
- 省略回调、返回 `undefined` 或返回与当前情况不符的选择时，页面读写仍可用，`startHost()` 和 `startBackground()` 不会启动模块的 `background`。下次打开仍可确认。暂停期间，已有计划的启用设置、任务进度和待发消息保持原样。

### 迁移失败后

迁移失败或中断后，任一端接管时会先恢复起始版本。兼容起始版本的程序可以打开目录，通过 `session.migrationFailure` 读取提示。

需要较新版本的程序会收到 `@rain-noyau/core` 导出的 `MigrationRecoveryError`。其中 `message` 包含失败原因，`restoredVersion` 是恢复后的版本号。[用 v1 笔记验证迁移和恢复](../examples/migration.md)

### 等待升级确认时

会话保留迁移保护点，只放行模块在 `observable` 中声明的读取操作，并以只读事务执行。业务写入、分步提交操作和后台任务暂停。确认成功后若清理中断，下次打开时会继续使用目标版本并清理残留。

## session.handle() {#handle}

```ts
session.handle(request: Request, entry?: 'local' | 'guest'): Promise<Response>
```

传入页面资源或[业务模块](./http/modules.md)的请求，返回对应的响应。会话关闭后，新请求返回 HTTP 503。

宿主在受理页面请求时用 `entry` 标明入口，供核心检查[管理操作权限](./product-entry.md#management-access)。桌面 App 和 Server 本机入口传 `'local'`，获准访问的局域网访客传 `'guest'`。省略时按 `'guest'` 处理。自定义宿主须先完成访问验证，再根据实际入口传值。请勿从请求参数或请求头中读取此值。

## session.startHost() {#start-host}

```ts
session.startHost(host: {
  report(message: string): void | Promise<void>
  confirmUpgrade?(): void | Promise<void>
  canUpdateInPlace?(product: string, version: string): boolean
  read(path: string, body: string): Promise<Json>
  active(): boolean
}): Promise<void>
```

内置运行端已调用此方法。自行接入[固定入口](./launcher.md#launch-product)的宿主将收到的 `upgradeId` 传入 `openProduct`，在主窗口加载或本机接口开始监听后调用一次 `startHost`。如果需要报告上次回档，`report` 接收恢复提示，显示或记入日志后返回。`read` 将给出的相对路径和 JSON 正文作为 POST 请求发给当前运行端，返回成功响应的 `data`，请求失败时抛出错误。`active` 返回当前窗口或监听是否仍然可用。

可选的 `canUpdateInPlace(product, version)` 由宿主核对产品标识、当前产品版本与本次安装的升级入口，返回是否支持原地升级。分步提交操作通过 [ActionContext](./module-runtime.md#module-actions) 查询此能力。

有 `upgradeId` 时，核心将读回结果交给产品声明的 `upgrade.confirm`。自行切换程序并使用 `upgrading: true` 时，通过 `confirmUpgrade` 完成读回和确认。成功启动后台工作后，Promise 兑现为 `undefined`。启动失败时 Promise 拒绝，宿主应调用 `session.close(error)` 并退出。

## session.confirmUpgrade() {#confirm-upgrade}

```ts
session.confirmUpgrade(): void
```

仅当你用 `upgrading: true` 自行管理升级和程序回退时，才需要手动确认。通过运行端从原目录读回预期数据、确认整次升级成功后，调用此方法，再调用 `session.startBackground()`。

使用 `upgradeId` 时，请通过 [session.startHost()](#start-host) 完成确认。此时直接调用 `session.confirmUpgrade()` 会抛出错误。

## session.startBackground() {#start-background}

```ts
session.startBackground(): void
```

直接使用 `@rain-noyau/core` 的宿主通过 `openProduct(product, directory)` 取得会话。在产品可以受理业务操作时，调用 `session.startBackground()` 启动已注册的后台工作。它无参数，返回 `void`，重复调用只启动一次。退出时请等待 `session.close()` 完成。

内置桌面 App 会在主窗口加载产品页后调用此方法，独立 Server 会在开始监听后调用。

## session.close() {#close}

```ts
session.close(reason?: unknown): void | Promise<void>
```

停止受理操作并释放资料目录。有在途操作时，返回的 Promise 会等它们收尾。请使用 `await session.close()` 等待关闭完成。

随升级迁移还在等待确认时，正常关闭会恢复起始资料，并将传入的 `reason` 记录为失败原因。如果进程强退，下一端接管时继续恢复。
