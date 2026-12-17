# 程序升级与回档

使用 `@rain-noyau/core` 自行编写固定入口时，先定义新版如何核对旧资料，再选择启动方式。使用打包工具时，请直接查看[桌面更新](../guide/desktop-package.md#upgrade)或 [Server 更新](../guide/server-package.md#upgrade)。

## UpgradeDeclaration {#upgrade-declaration}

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
```

| 字段 | 用途 |
| --- | --- |
| `version` | 当前程序的版本。新旧版本须不同。 |
| `timeoutMs` | 新版首次启动的最长等待时间，取 1 到 2147483647 之间的整数毫秒。无需迁移时从候选进程启动起计时，需要迁移时从迁移完成起计时。 |
| `read` | 本版产品在 `observable` 中声明的读取操作。省略 `input` 时按 `null` 处理。 |
| `confirm(actual, previous)` | `actual` 是新版从主窗口或本机接口读到的值，`previous` 是旧版读取的结果。按迁移规则核对两者，只有返回 `true` 才确认就绪。正常读到的空结果也可以接受。读取出错请抛出错误。 |

## bindProductDirectory() {#bind-product-directory}

从 `@rain-noyau/core` 导入。适用于普通启动时直接打开当前程序、只在安装更新时调用 `launchProduct()` 的入口。

```ts
function bindProductDirectory(installation: string, directory: string, options?: { portable?: boolean }): string
```

传入可写的安装目录和资料目录。首次调用会创建缺失的资料目录并绑定其实际路径，后续调用返回同一实际路径。两个目录互相包含、原资料目录丢失、路径不符或安装目录被占用时抛出错误。绑定只负责核对路径，运行端打开资料时仍需取得独占权。

设置 `portable: true` 时，资料须位于安装目录同级的 `data` 目录，且已经存在。框架绑定这一相对位置，整体移动后返回新位置的实际路径。不能把固定安装改成便携绑定，也不能把便携入口改成固定安装。启动产品时仍须处理[移动或复制的选择](./session.md#portable)。

## launchProduct() {#launch-product}

从 `@rain-noyau/core` 导入。在产品的固定入口调用，每次运行一个桌面 App 或独立 Server。[升级与回档示例](../examples/upgrade.md)

```ts
interface CandidateInfo {
  dataVersion: number
  timeoutMs: number
  startupTimeoutMs?: number
}

interface ProductLauncher {
  installation: string
  directory: string
  portable?: boolean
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

### 启动参数

- `installation` 是该产品独用、可写的安装目录。固定入口放在 `current` 外，当前程序放在 `current` 内。`.noyau-upgrade` 由框架管理，用户另存的安装包请放在这两个目录之外。
- `directory` 是与该安装目录配对的资料目录，二者不能互相包含。首次普通启动可以创建资料目录。后续启动使用同一实际路径。
- `portable` 默认为 `false`。便携入口传入 `true`，目录约束与 [bindProductDirectory()](#bind-product-directory) 相同。
- `signal` 用于前台停服。中止时，固定入口通过进程间通信向运行中的子进程发送 `{ stop: true }`，等待它退出，并停止拉起后续进程。子进程收到消息后应完成在途操作并退出。[支持升级的 Server 包](./server.md#commands)已处理这条消息。
- `command` 返回可执行文件及其参数。直接启动 Electron 或 Node.js 进程，保留与固定入口的进程间通信。把传入的实际程序目录、资料目录和可选的 `upgradeId` 交给程序。候选程序须将标识传给 [runDesktop()](./desktop.md#run-desktop) 或 [serve()](./server.md#serve)。正常启动与恢复旧程序时省略标识。

### 更新选项

仅在用户要求升级时传入 `update`。框架取得资料目录独占权，记录程序版本、实际目录、资料版本及读取结果。准备过程中发生错误，请从对应的回调抛出错误。

| 回调 | 职责 |
| --- | --- |
| `update.load` | 从旧程序和候选程序目录加载共享产品入口，只读取声明。提供 `inspect` 时，`load` 只加载旧程序。 |
| `update.download` | 将安装包存入框架提供的缓存目录。 |
| `update.unpack` | 核对安装包并把完整程序解压到候选目录。准备完成后由框架切换程序。 |
| `update.inspect` | 候选程序需要另一版运行时时使用。接收候选程序目录和原资料目录，用候选运行时读取声明，返回 `CandidateInfo`。 |

`CandidateInfo` 包含资料版本 `dataVersion`（未声明迁移时为 1）和首次启动时限 `timeoutMs`。需要迁移时，可用 `startupTimeoutMs` 限制从进程启动到开始迁移的等待时间。两个时限都以毫秒为单位，迁移耗时不计入其中。省略 `startupTimeoutMs` 时不限制这段时间，桌面包使用 30 秒。

### 从运行中的 App 发起升级

使用[支持升级的桌面包](./desktop.md#desktop-update)时，直接调用产品工厂收到的 `update` 即可。自行实现固定入口时，可以提供 `updateOnExit`。

1. 子进程用 `process.send({ update: request })` 请求升级。
2. 子进程以退出码 0 结束后，框架将最后一份请求传给 `updateOnExit`。异常退出会丢弃请求。
3. 回调返回与 `update` 相同的配置即可开始升级，返回 `undefined` 则结束。

### 返回值与恢复

程序退出后，Promise 兑现为退出码。如果刚退出的程序仍占用目录，框架会短暂等待后重试。

- **升级成功**　程序和资料共用一条成功记录。退出时清理旧程序和安装包缓存，清理中断后下次启动继续。
- **升级失败**　固定入口自动恢复并运行旧程序，返回恢复后程序的退出码。
- **无法安全恢复**　无法取得独占权、找不到原目录或无法安全恢复时，Promise 拒绝。

自行管理程序切换时，仍可向运行端传入 `confirmUpgrade` 回调。此时运行端要求在回调完成前通过主窗口或本机接口成功调用可订阅的读取操作。即使资料版本不变，确认期间也暂停业务写入和任务。该回调只管理本次会话的确认，固定入口的程序回档和超时处理使用上面的 `upgradeId`。
