# Credentials 方法与模块操作

## createCredentialsModule()

从 `@rain-noyau/credentials` 导入，用在两端共享的产品入口中。

```ts
function createCredentialsModule(options: CredentialsOptions): CredentialsModule

interface CredentialsOptions {
  local?: {
    directory: string
    key(): Uint8Array | Promise<Uint8Array>
  }
  external?(ref: string): string | undefined | Promise<string | undefined>
  exportable?: readonly string[]
}
```

返回标识为 `credentials` 的产品模块。把它放入 `modules`，由产品逐项配置 [managementAccess](../../api/product-entry.md)。

- `local.directory` 指定本机凭据库的专用目录。请使用资料目录和页面目录以外的绝对路径。本机凭据按引用分别用 AES-256-GCM 加密，随机生成每次写入的初始向量，并在解密时验证引用。
- `local.key()` 返回由产品安全保管的 32 字节密钥。两端共用同一个库时，需要提供相同密钥。密钥不可用时本机凭据不可用。
- `external(ref)` 按引用向外部来源取值。没有本机值或本机库不可用时才调用。返回非空字符串表示可用，返回 `undefined` 或空白文本表示缺失。来源抛错时使用固定提示。未配置 `local` 时可以单独使用外部来源。
- `exportable` 列出产品允许迁移的引用，默认空。只有当前可用、本机托管且列出的引用才会显示为可导出。此配置本身不会导出凭据。要进行迁移，在 [Transfer](../transfer/api.md#export-credentials) 中设置 `credentials: true`，让用户从 `list` 的结果中选择要迁移的引用。

## credentials.status()

```ts
function status(ref: string): Promise<CredentialStatus>

type CredentialStatus = { ref: string; exportable: boolean } & (
  | { available: true; source: 'local' | 'external' }
  | { available: false; reason: string }
)
```

传入凭据引用，按当前端实际可用的来源返回状态。引用须是包含非空白字符的有效 Unicode 文本，不能包含空字符。请使用公开、稳定的名称，避免在引用中放入凭据内容。

## credentials.resolve()

```ts
function resolve(ref: string): Promise<CredentialResult>

type CredentialResult =
  | { available: true; source: 'local' | 'external'; value: string }
  | { available: false; reason: string }
```

在后台即将使用凭据时调用，每次重新取值。可用时返回凭据内容，缺失时返回重新授权提示。没有对应的页面操作或 HTTP 端点。请勿将返回的 `value` 放入页面、任务、日志、回执或错误消息。

## 模块操作

在页面从 `@rain-noyau/extension-contract/client` 导入 `callOperation`。成功时返回的 Promise 包含 `{ data, version }`，版本为字符串。

| 调用 | 返回的 `data` |
| --- | --- |
| `callOperation('credentials', 'set', { ref, value })` | 新增或替换本机值后的 `CredentialStatus`。使用非空白字符串，保留原始值 |
| `callOperation('credentials', 'remove', { ref })` | 撤销本机值后的 `CredentialStatus`。保留引用，外部来源仍可用时显示该来源 |
| `callOperation('credentials', 'status', { ref })` | 单个引用的 `CredentialStatus`，也可查询仅由外部来源提供的引用 |
| `callOperation('credentials', 'list')` | 当前资料已登记的引用及其状态组成的 `CredentialStatus[]` |

首次 `set` 时将引用登记到 `credentials:credential` 的 `ref` 字段。普通资料导出可以为该字段配置导出标记。查询状态不会登记新引用。没有本机库时，`set` 和 `remove` 都会被拒绝。所有管理操作默认仅后台可用。

[安装与接入](./index.md) · [HTTP 端点](./http.md)
