# 桌面 App

用 [runDesktop()](#run-desktop) 打开主窗口，用 [packDesktop()](#pack-desktop) 生成发布包。要支持应用内安装更新，请再提供[产品工厂](#desktop-update)。

## runDesktop() {#run-desktop}

从 `@rain-noyau/desktop` 导入。在 Electron 主进程的入口调用它，框架会注册页面协议、等待应用就绪并打开主窗口。

```ts
interface DesktopProduct extends HostProduct {
  window?: DesktopWindow
  tray?: DesktopTray
  notifications?: { attach(source: typeof Notification, showWindow: () => void): () => void }
}

function runDesktop(product: DesktopProduct, directory: string, options?: {
  portable?: PortableOptions
  retryMigration?: boolean
  upgradeId?: string
  confirmUpgrade?(window: BrowserWindow): void | Promise<void>
}): Promise<BrowserWindow>
```

- `product` 指定要加载的页面和业务模块。在桌面入口上添加 [`window`](#window) 可定制主窗口，添加 [`tray`](#tray) 可启用后台驻留。
- `notifications` 接收与推送模块共用的 [桌面通知渠道](../extensions/push-desktop/api.md)。宿主传入 Electron 的 `Notification` 和恢复本次主窗口的函数，退出时解绑。配合 `tray` 可在关窗驻留时点击通知唤回原窗口。
- `directory` 指定资料目录。普通启动时会创建缺失的目录。升级时必须打开原目录。
- 自行提供便携入口时，用 [portable](./session.md#portable) 记录实际路径并处理移动或复制的选择。使用便携发布包时，框架已配置此选项。
- 用户确认重试上一次失败的迁移后，传入 `{ retryMigration: true }`。[迁移历史资料](../guide/migration.md)
- 使用 [固定入口](./launcher.md#launch-product) 时，把它给出的 `upgradeId` 原样传入。首次启动会在主窗口调用 `product.upgrade.read` 指定的操作，产品确认后由核心记录成功。回档后首次打开会显示失败阶段、实际程序版本、目录和资料版本。
- 自行切换程序时，传入 `confirmUpgrade(window)`。主窗口加载后，通过产品页面读回原目录中的预期数据。确认整次升级成功后返回，框架才清理迁移保护点并启动任务。抛错或返回被拒绝的 Promise 会关闭会话并回到起始资料版本。
- 启动成功后，Promise 返回 Electron 的 `BrowserWindow`。启用托盘后，再次启动同一桌面 App 打开同一资料目录时，会唤回原窗口，第二个进程正常退出。升级成功后新版首次驻留期间，从原入口再次启动也能唤回同一窗口，升级入口继续持有安装锁。其他实例占用目录时，Promise 拒绝。通过目录别名启动也遵循这些规则。普通启动会弹出提示。带 `upgradeId` 的候选程序直接报告启动失败并退出，由固定入口处理恢复。

## window {#window}

从 `@rain-noyau/desktop` 导入 `DesktopWindow` 和 `DesktopWindowControls` 类型。[运行自定义标题栏示例](../guide/desktop-package.md#window)

```ts
interface DesktopWindow {
  width?: number
  height?: number
  minWidth?: number
  minHeight?: number
  frame?: boolean
  titleBarStyle?: 'default' | 'hidden'
  backgroundColor?: string
  icon?: string | NativeImage
  controls?: boolean
}

interface DesktopWindowControls {
  minimize(): void
  maximize(): void
  restore(): void
  close(): void
}
```

- `width`、`height` 指定主窗口初始宽高，默认 840 × 680。尺寸以设备独立像素为单位，包含系统边框和标题栏。
- `minWidth`、`minHeight` 指定允许缩小到的宽高，默认不另设下限。实际大小还受系统窗口管理器约束。
- `frame` 默认为 `true`，设为 `false` 可创建无边框窗口。`titleBarStyle` 默认为 `'default'`，设为 `'hidden'` 可隐藏系统标题栏。自绘标题栏时请提供移动和关闭窗口的方式。
- `backgroundColor` 指定窗口底色，默认白色。可以使用 `'#253648'` 等 CSS 颜色值。网页自行绘制的背景会覆盖它。
- `icon` 为图标文件的绝对路径或 Electron 的 `NativeImage`，省略时使用系统默认的应用图标。窗口图标与托盘图标分别配置。
- `controls` 默认为 `false`。设为 `true` 后，产品主页面可使用 `window.noyauWindow`。子框架、外部页面和独立 Server 不会注入这个对象。窗口配置不能覆盖浏览器的沙箱、上下文隔离或 Node.js 集成设置。

### window.noyauWindow

四个方法均不接收参数，返回 `void`。调用后由主进程处理，窗口状态可能稍后才改变。

| 方法 | 效果 |
| --- | --- |
| `minimize()` | 将主窗口最小化 |
| `maximize()` | 将主窗口最大化 |
| `restore()` | 从最小化恢复到先前状态，或从最大化恢复到普通大小 |
| `close()` | 请求关闭主窗口。启用后台驻留时隐藏窗口，否则关闭最后一个窗口后退出 |

## tray {#tray}

`DesktopProduct` 和 `DesktopTray` 类型均从 `@rain-noyau/desktop` 导入。省略 `tray` 时，关闭最后一个窗口会退出应用。[运行托盘示例](../guide/desktop-package.md#tray)

```ts
interface DesktopTray {
  icon: string | NativeImage
  tooltip?: string
  menu?(actions: { show(): void, quit(): void }): Menu
}
```

- `icon` 是托盘图标的绝对路径或 Electron 的 `NativeImage`。请使用可见图标。
- `tooltip` 是鼠标悬停时的提示，默认使用应用名称。
- `menu(actions)` 在主窗口创建后调用，返回 Electron 的 `Menu`。省略时提供「打开」和「退出」。自定义菜单时，请保留退出入口。
- `actions.show()` 恢复并聚焦原窗口。点击托盘图标也会恢复窗口。
- `actions.quit()` 调用 Electron 的 `app.quit()`。两者都返回 `void`。开始退出时停止受理新工作，等已受理的写入和在途任务收尾后释放资料目录。不要用 `app.exit()` 强制退出代替这一流程。

启用后，关闭主窗口会隐藏窗口，后台工作继续运行。应用按资料目录的真实路径在原 Electron `userData` 目录下使用独立子目录，让不同资料可分别启动。请在 Electron 就绪前调用 `runDesktop()`，由框架申请单实例锁。资料目录仍由核心独占，驻留期间独立 Server 无法接管。

## packDesktop() {#pack-desktop}

从 `@rain-noyau/desktop/pack` 导入，在 Node.js 构建脚本中同步调用。[打包桌面 App](../guide/desktop-package.md)

```ts
type Format = 'zip' | 'exe' | 'tar.gz'

function packDesktop(options: {
  project: string
  product: string
  entry: string
  files?: readonly string[]
  output: string
  formats?: readonly Format[]
  installDrives?: readonly string[]
  upgrade?: { directory: string; portable?: false } | { portable: true; directory?: never }
}): Array<{
  product: string
  version: string
  runtime: 'desktop'
  platform: 'windows' | 'ubuntu'
  arch: 'x64' | 'arm64'
  format: Format
  file: string
  noyauVersion: string
  electronVersion: string
  sha256: string
}>
```

- `project` 是桌面项目目录，打包时读取其中的 `package.json` 和已安装的依赖。
- `product` 用于发布包名、程序名和快捷方式名。以英文字母或数字开头，可以包含连字符和下划线。
- `entry` 是 Electron 主进程入口。`files` 列出附带的文件和目录，默认为空数组。两者都用相对项目目录的路径，目录会递归复制。请避开符号链接、资料目录和输出目录。资源目录的任何一层都不能包含 `node_modules`，请在 `dependencies` 里声明运行依赖。
- `output` 是尚未创建的输出目录。它和 `project` 的相对路径均从调用脚本时的工作目录解析。
- `formats` 默认选择本机的全部格式。Windows 可选 `zip`、`exe` 中的一种或两种。Linux 构建机生成面向 Ubuntu 24.04 的 `tar.gz`。清单中的 `platform` 表示交付目标，验收时请在对应架构的目标系统上运行最终文件。
- `installDrives` 仅在生成 Windows 安装版时生效。省略时不限制盘符。提供时使用非空数组，每项是一个不区分大小写的英文字母，如 `['D', 'E']`。格式不符时打包抛错。默认位置和用户选择的位置都要符合此限制。
- `upgrade` 可选。设置后，`entry` 指向下方的产品工厂。用相对用户主目录的路径指定 `directory`，例如 `.noyau/notes`。首次启动会绑定实际资料目录，新旧版必须使用相同的路径。省略 `upgrade` 时仍直接运行原来的 Electron 入口。
- 使用 `upgrade: { portable: true }` 生成[便携目录](../guide/desktop-package.md#portable)。不再传入 `directory`。Windows 只生成 `zip`，Ubuntu 只生成 `tar.gz`，不支持 `exe`。更新包也要采用相同模式。桌面入口会忽略 `--data-dir`，始终打开随包移动的 `data`。

打包时会找到工作区依赖的实际目录并复制。对于依赖目录内部的符号链接，Ubuntu 包会保留指向包内文件的相对链接，指向包外时会报错。Windows 包不支持依赖目录内部的链接，请先将这些依赖构建为普通文件。

返回值与输出目录中的 `manifest.json` 内容相同。每项包含产品标识和版本、运行端、平台、架构、格式、文件名、实际使用的 Noyau 和 Electron 版本及最终文件的 SHA-256 十六进制摘要。依赖缺失、框架版本不一致、平台或格式不受支持、输出目录已存在或打包失败时抛出错误。

### Windows 安装程序 {#windows-install}

```text
<安装包.exe> --install-default <本地应用数据目录> <快捷方式目录>
<安装包.exe> --install <安装父目录> <快捷方式目录>
```

- 不传参数时显示安装窗口，默认使用当前用户的本地应用数据目录和桌面。可点「更改位置…」选择父目录。[验证安装位置](../guide/desktop-package.md#windows-install)
- `--install-default` 在本地应用数据目录下的 `Programs\<product>` 安装。`--install` 在安装父目录下的 `<product>` 安装。两者均不显示窗口，在快捷方式目录创建 `<product>.lnk`。
- 已有同名安装目录、文件或快捷方式时拒绝覆盖。启用升级时，程序和资料目录不能相同或互相包含。安装程序按实际路径核对盘符和资料目录。
- 成功或用户取消时退出码为 `0`，安装失败时为 `1`，命令行参数不符合上述格式时为 `2`。命令行安装失败会将 UTF-8 编码的提示写入标准错误。

## 支持升级的桌面包 {#desktop-update}

启用 `upgrade` 后，`entry` 使用 CommonJS 导出一个同步函数。框架会打开主窗口，产品只需返回带有[首次启动声明](./launcher.md#upgrade-declaration)的产品入口。

```ts
type UpdateFile = { version: string; file: string; sha256: string }

function createProduct(directory: string, desktop: {
  format: 'zip' | 'exe' | 'tar.gz'
  update?(folder: string, item: UpdateFile, when?: 'now' | 'onExit'): void
}): DesktopProduct & { upgrade: UpgradeDeclaration }
```

- `directory` 是资料目录的实际路径。`format` 是当前安装使用的发布格式。
- `update(folder, item, when?)` 由运行中的 App 调用。`folder` 是本地更新包所在的目录，`item` 是可信发布清单中与当前产品、平台、架构和格式匹配的条目。调用前请由产品确认来源和版本。不要直接采用页面传入的文件路径或摘要。
- `when` 默认为 `'now'`，校验通过后请求正常退出。设为 `'onExit'` 会安排在真正退出时安装，关闭主窗口进入后台驻留不触发安装。可以将 `update` 作为 [Updates 的安装选项](../extensions/updates/desktop.md)，让页面只选择时机。
- 只有运行中的 App 会收到 `update`。在程序切换前，框架还会调用工厂读取新旧声明，此时省略 `update`。请将发起升级等操作放进事件处理函数，避免在创建产品入口时打开窗口或修改资料。`upgrade.version` 须与应用自身的 `package.json` 一致。

文件名、版本或 SHA-256 校验失败时，`update` 抛出错误，App 仍可使用。校验通过后返回 `undefined`。框架在退出后再次校验缓存中的副本，用候选包自己的 Electron 读取升级声明，再切换完整程序并打开新版。新版首次启动未通过确认时，自动恢复旧版程序、运行时和资料。[接入桌面升级](../guide/desktop-package.md#upgrade)
