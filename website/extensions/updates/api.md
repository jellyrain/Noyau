# Updates 方法与模块操作

从 `@rain-noyau/updates` 导入以下方法。

## createUpdatesModule()

```ts
function createUpdatesModule(options: UpdatesOptions): UpdatesModule

interface UpdatesOptions {
  product: string
  version: string
  source: UpdateSource
  directory: string
  programDirectory?: string
  format?: 'zip' | 'exe' | 'tar.gz'
  intervalMs?: number
  install?(folder: string, item: UpdateItem, when: 'now' | 'onExit'): void
}

interface UpdatesModule extends ProductModule {
  downloaded(): DownloadedUpdate | undefined
}
```

返回标识为 `updates` 的模块，加入产品入口的 `modules`。每个运行实例创建自己的模块。管理操作默认仅后台可用，请按操作配置 [managementAccess](../../api/product-entry.md#management-access)。

- `product` 是打包用的产品标识，`version` 是当前产品版本。按主、次、修订版本号依次比较，忽略构建信息。只推荐高于当前版本的最高稳定版。同号正式版高于预发布版。
- `source` 由产品入口指定，提供版本、SHA-256 和包地址。仅接受 HTTPS，本机调试允许 HTTP 回环地址。
- `directory` 为下载目录，建议使用独立的绝对路径。扩展会新建子目录，按真实路径拒绝落入程序或资料目录的下载。自行启动产品脚本时，用 `programDirectory` 补充保护脚本所在目录。请确保下载目录不对网页公开，仅受信任的用户能写入。
- `format` 在 Windows 上默认为 `zip`，Ubuntu 上默认为 `tar.gz`。Windows 桌面安装版指定 `exe`。扩展根据当前进程识别运行端、系统和架构，检查清单与打包文件名是否一致。
- `install` 用于[可升级桌面包](./desktop.md)。传入桌面产品工厂收到的 `update`，并将同一工厂收到的 `format` 传给模块。运行端只把已下载目录和清单项交给启动器。
- `intervalMs` 指定定时检查间隔，取 1 到 2147483647 之间的整数，单位为毫秒。默认只手动检查。运行端就绪后等待一个间隔再检查，下载期间和 `ready` 时保留原结果。关闭运行端会中止在途请求。

## manifestSource() 与 githubReleases()

```ts
function manifestSource(url: string): UpdateSource
function githubReleases(repository: string, api?: string): UpdateSource

type UpdateSource = (signal: AbortSignal) => Promise<readonly Release[]>
type Release = { item: UpdateItem; url: string }
type UpdateItem = {
  product: string
  version: string
  runtime: 'desktop' | 'server'
  platform: 'windows' | 'ubuntu'
  arch: string
  format: 'zip' | 'exe' | 'tar.gz'
  file: string
  sha256: string
  noyauVersion: string
  nodeVersion?: string
  electronVersion?: string
}
```

- `manifestSource(url)` 读取指定的 `manifest.json` 数组，用每个条目的 `file` 从清单所在目录下载对应文件。
- `githubReleases(repository, api?)` 接受 `owner/repo` 形式的公开仓库名。API 根地址默认是 `https://api.github.com`，可传入兼容的服务地址。只采用同一正式 Release 的 `manifest.json` 和同名附件。
- 也可自定义更新源，按 `signal` 取消检查。返回每个清单项及对应的下载地址。Server 条目保留打包时的 `nodeVersion`，桌面条目保留 `electronVersion`。文件摘要为 64 位小写十六进制 SHA-256。

## 模块操作

页面从 `@rain-noyau/extension-contract/client` 导入 `callOperation`，检查、下载和查询的返回值为 `Promise<{ data: UpdateStatus, version: string }>`。后台使用 `runtime.call`，直接取得操作结果。

| 调用 | 返回的 `data` |
| --- | --- |
| `callOperation('updates', 'check')` | 等待本次检查完成。找到新版返回 `available`，没有更高稳定版返回 `current`。已有检查或下载时返回现有进度 |
| `callOperation('updates', 'download')` | 开始下载选中的版本，立即返回 `downloading`。下载中或已完成时再次调用返回当前状态 |
| `callOperation('updates', 'status')` | 当前运行实例中的最新状态，包括可公开的失败原因 |

```ts
type UpdateStatus = {
  status: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'failed'
  version?: string
  received?: number
  total?: number
  manifest?: string
  canUpdateInPlace?: boolean
  reason?: string
  when?: 'now' | 'onExit'
}
```

初始状态为 `idle`。检查时为 `checking`。选中版本后，`data.version` 是目标产品版本。下载时 `received` 和 `total` 以字节计，响应未提供长度时省略 `total`。校验成功后，`manifest` 是只含所选条目的本地清单绝对路径。目标不符、下载中断或摘要不符时，`failed` 附带 `reason`，没有可交付的本地清单。下载失败后可以重试。

`status` 操作在独立 Server 上还会返回 `canUpdateInPlace`，即当前安装是否支持原地升级。通过带 `upgrade` 的 [Server 发布包](../../guide/server-package.md#online)启动、产品标识与当前版本匹配且有 `update` 命令时为 `true`。普通包即使下载成功也返回 `false`。此字段不保证新版能通过安装时的复核。`check`、`download` 的返回值和桌面端的状态省略此字段。

### 在桌面 App 安装

`callOperation("updates", "install", input)` 的 `input` 类型为 `{ when: "now" | "onExit" }`。

`when` 必填。传入 `'now'` 会发起正常退出，传入 `'onExit'` 则等到用户退出。只在桌面端注册，需要单独授权。只有从可升级包启动、传入 `install` 且状态为 `ready` 时才能安装。文件由模块选定，页面不能附带路径、清单或摘要。

受理后返回 `Promise<{ data: { when: 'now' | 'onExit', version: string }, version: string }>`。`data.version` 是选中的产品版本，外层是框架版本。选择生效后，状态中的 `when` 记录本次选择，重新检查也会保留这次下载。重复提交同一选择返回原结果，改用另一时机会被拒绝。立即安装时窗口可能先于回执关闭，请通过原入口核对新版和读回内容。

## updates.downloaded()

```ts
type DownloadedUpdate = { folder: string; item: UpdateItem }
function downloaded(): DownloadedUpdate | undefined
```

产品后台从创建的模块实例上调用。成功后得到本地目录和经核对的清单项副本。尚未安排安装时，重新检查会清空选择，未下载或下载失败时返回 `undefined`。已经下载的文件保留在磁盘上。下载完成只表示文件通过校验，安装前仍需由原有更新流程重新核验。

[安装与接入](./index.md) · [HTTP 端点](./http.md)
