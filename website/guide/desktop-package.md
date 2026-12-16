# 打包桌面 App

在目标系统上构建一次，用户就能从解压后的程序或安装生成的桌面快捷方式打开产品。每个桌面包都带有对应架构的 Electron、产品入口、页面和运行依赖。

只需分发免安装版或安装版，完成前三节即可。如果希望用户以后能从原图标打开新版，请从第一版就[启用应用内更新](#upgrade)。

## 准备桌面入口

接着[快速上手](./quick-start.md)中的项目，在 `hello-noyau` 目录里操作。确认 `package.json` 中有产品版本，例如 `"version": "1.0.0"`，并在 `dependencies` 中用精确版本声明 `@rain-noyau/desktop`。打包时会核对实际安装的框架包和 Electron。

将 `desktop.cjs` 中的资料目录放在用户主目录里。这样，即使用户将程序解压到另一个位置，也能打开同一份资料。

```js [desktop.cjs]
const { homedir } = require('node:os')
const { join } = require('node:path')
const { runDesktop } = require('@rain-noyau/desktop')
const product = require('./product.cjs')

runDesktop(product, join(homedir(), '.hello-noyau'))
```

## 生成发布包

新建 `pack.cjs`，把桌面入口引用的本地文件和构建好的页面列在 `files` 里。运行时需要的 npm 包写入 `dependencies`，打包时会一并收集它们的依赖。使用原生模块时，请先为目标架构的 Electron 构建模块。

```js [pack.cjs]
const { packDesktop } = require('@rain-noyau/desktop/pack')

const manifest = packDesktop({
  project: __dirname,
  product: 'hello',
  entry: 'desktop.cjs',
  files: ['product.cjs', 'ui'],
  output: 'dist/hello-1.0.0',
})
console.table(manifest)
```

如果你还完成了[保存与读取资料](./save-data.md)，请把 `app.cjs` 和 `notes.cjs` 也加入 `files`。打包示例使用主目录下的 `.hello-noyau`，不会自动导入开发时的 `data`。

在与目标架构相同的 Windows 或 Ubuntu 24.04 上运行 `node pack.cjs`。使用系统的 `tar`，生成 Windows 安装版时还会调用系统自带的 .NET Framework 编译器。每次构建请指定一个新输出目录。

| 目标系统 | 默认格式 | 用户从哪里打开 |
| --- | --- | --- |
| Windows x64，兼容目标为 Windows 10 22H2 起 | `.zip`、`.exe` | 解压后双击 `hello/hello.exe`，或运行安装包后双击桌面上的 `hello` 快捷方式 |
| Windows 11 ARM64 | `.zip`、`.exe` | 与 Windows x64 相同 |
| Ubuntu 24.04 x64、ARM64 | `.tar.gz` | 管理员解压后，普通用户在文件管理器中打开 `/opt/hello/hello` |

沿用快速上手的页面时，每个入口都应打开显示「你好，Noyau！」的窗口。Windows 用户可以[选择安装位置](#windows-install)。只交付免安装版时，在上面的选项里加上 `formats: ['zip']`。

## 核对最终文件

在 Windows x64 上，输出目录中应有 `hello-1.0.0-desktop-windows-x64.zip`、`hello-1.0.0-desktop-windows-x64.exe` 和 `manifest.json`。清单为每个文件记录实际使用的 Noyau 和 Electron 版本及 SHA-256。用 PowerShell 的 `Get-FileHash dist/hello-1.0.0/* -Algorithm SHA256` 或 Ubuntu 的 `sha256sum dist/hello-1.0.0/*.tar.gz` 核对摘要。

Ubuntu 24.04 上，Electron 的沙箱助手 `chrome-sandbox` 需要由 root 持有并保留模式 `4755`。确认归档来源可信、摘要相符且 `/opt/hello` 尚不存在后，在项目根目录让管理员执行以下命令。解压完成后，用普通用户从文件管理器打开程序。

```sh
sudo tar --extract --gzip --keep-old-files --same-permissions --directory /opt --file dist/hello-1.0.0/*.tar.gz
```

在本地 Windows 11 x64、Windows 11 ARM64 或对应架构的 Ubuntu 24.04 上，分别验收每个准备交付的文件。用自己的产品保存一条可识别的内容，关闭窗口，从同一入口重新打开，核对读回值。免安装版和安装版分别记录文件名、摘要、入口和实测结果。

[用最小笔记自动复验](../examples/desktop-package.md) · [打包 API](../api/desktop.md#pack-desktop)

### 在 Windows 上选择安装位置 {#windows-install}

双击 `.exe` 安装包，核对窗口中的完整路径。直接点「安装」会把程序放到当前用户的 `%LOCALAPPDATA%\Programs\hello`。要把程序放到其他位置，点「更改位置…」，选择可写的父目录。例如，选中 `D:\应用` 后，窗口应显示 `D:\应用\hello`。安装完成后，桌面上 `hello` 快捷方式的目标是 `D:\应用\hello\hello.exe`。

如果已存在同名目录、文件或快捷方式，安装程序会停止并提示冲突的位置。请保留已有资料，另选位置或确认是否已安装。对于[支持升级的产品](#upgrade)，安装目录与 `upgrade.directory` 指定的资料目录不能重叠。更换安装位置不会改变产品的资料路径。已经安装的用户请从 App 安装更新，成功或回档后都从原快捷方式重开。

默认不限制盘符。如果产品只允许安装到指定磁盘，例如 D 盘和 E 盘，在 `packDesktop()` 选项里加上 `installDrives: ['D', 'E']`。重新打包后，用户选择其他磁盘会看到允许使用的盘符。这个选项只影响 Windows 安装版。

#### 在临时目录中验证两种位置

沿用上面未限制盘符的 `hello` 发布包。在项目根目录新建以下脚本。这两个命令分别提供临时的本地应用数据目录和自选父目录，还会分别指定存放快捷方式的位置，方便在一台电脑上验证两次安装。

```js [check-installer.cjs]
const { execFileSync } = require('node:child_process')
const { mkdtempSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')

const output = join(__dirname, 'dist/hello-1.0.0')
const { file } = require(join(output, 'manifest.json')).find(item => item.format === 'exe')
const installer = join(output, file)
const root = mkdtempSync(join(tmpdir(), 'hello-'))
execFileSync(installer, ['--install-default', join(root, 'Local'), join(root, '桌面一')])
execFileSync(installer, ['--install', join(root, '我的应用'), join(root, '桌面二')])
console.log(root)
```

在 Windows 上运行 `node check-installer.cjs`，打开打印出的目录。检查两个 `hello.lnk` 的属性，目标应分别位于 `Local\Programs\hello` 和 `我的应用\hello`。从两个快捷方式依次启动产品，均应显示问候页面。退出后可以删除本次测试创建的临时目录。脚本只隔离安装位置和快捷方式，产品仍使用桌面入口指定的资料目录。

## 在页面中绘制标题栏 {#window}

要让标题栏和产品页面使用相同的配色，可以在桌面入口隐藏系统标题栏，启用窗口控制。在[快速上手](./quick-start.md)的项目里，将 `desktop.cjs` 改成下面的写法。这里用一个绿色方块作为窗口图标。

```js [desktop.cjs]
const { join } = require('node:path')
const { nativeImage } = require('electron')
const { runDesktop } = require('@rain-noyau/desktop')
const product = require('./product.cjs')

const window = {
  width: 760, height: 540,
  minWidth: 480, minHeight: 320,
  frame: false, titleBarStyle: 'hidden',
  backgroundColor: '#253648',
  icon: nativeImage.createFromBitmap(
    Buffer.alloc(32 * 32 * 4, Buffer.from([79, 171, 53, 255])),
    { width: 32, height: 32 },
  ),
  controls: true,
}

runDesktop({ ...product, window }, join(__dirname, 'data'))
```

在 `ui/index.html` 的 `<body>` 开头加入下面的内容。把标题栏设为可拖动区域，再给按钮设置 `no-drag`，这样按钮仍能收到点击事件。

```html
<style>
  body { margin: 0 }
  #titlebar {
    background: #253648;
    color: white;
    padding: 8px;
    app-region: drag;
  }
  #titlebar button { app-region: no-drag }
</style>
<header id="titlebar" hidden>
  我的第一个应用
  <button id="minimize">最小化</button>
  <button id="maximize">最大化</button>
  <button id="restore">还原</button>
  <button id="close">关闭</button>
</header>
<script>
  if (window.noyauWindow) {
    const bar = document.querySelector('#titlebar')
    for (const button of bar.querySelectorAll('button')) {
      button.onclick = () => window.noyauWindow[button.id]()
    }
    bar.hidden = false
  }
</script>
```

1. 执行 `pnpm exec electron desktop.cjs`。窗口应为 760 × 540，没有系统边框和标题栏。拖动深色标题栏可以移动窗口，向内缩小时应停在 480 × 320。可以在系统的窗口切换器中核对图标。
2. 点击「最小化」，从任务栏恢复窗口，再点击「最大化」和「还原」。窗口应回到原来的大小。点击「关闭」退出。如果还传了下方的 `tray`，窗口会隐藏到托盘。
3. 退出后执行 `node server.cjs`。浏览器会显示同一页的问候语，隐藏桌面专用的标题栏。

打包时，若使用图标文件，将它放在项目里，传入 `icon: join(__dirname, 'icon.png')` 并把 `icon.png` 加入 `files`。启用[应用内更新](#upgrade)时，将同一份 `window` 配置放到产品工厂返回的对象中。新版仍须读回原资料并通过产品确认，窗口出现时不代表升级已经成功。

[查看窗口配置和页面控制方法](../api/desktop.md#window)

## 关闭主窗口后继续运行 {#tray}

如果产品需要定时检查更新，可以在桌面入口传入 `tray`。关掉主窗口后，已注册的[后台任务](../extensions/tasks/index.md)继续运行。省略 `tray` 时，关掉最后一个窗口仍会退出。

用[快速上手](./quick-start.md)的项目试一试。为方便与 `server.cjs` 交接，这次用项目中的 `data` 目录。将 `desktop.cjs` 改为以下内容。示例直接生成一个绿色方块作为图标。

```js [desktop.cjs]
const { join } = require('node:path')
const { Menu, nativeImage } = require('electron')
const { runDesktop } = require('@rain-noyau/desktop')
const product = require('./product.cjs')

const tray = {
  icon: nativeImage.createFromBitmap(
    Buffer.alloc(16 * 16 * 4, Buffer.from([79, 171, 53, 255])),
    { width: 16, height: 16 },
  ),
  tooltip: '你好，Noyau！',
  menu({ show, quit }) {
    return Menu.buildFromTemplate([
      { label: '回到主页', click: show },
      { type: 'separator' },
      { label: '退出应用', click: quit },
    ])
  },
}

runDesktop({ ...product, tray }, join(__dirname, 'data'))
```

1. 执行 `pnpm exec electron desktop.cjs`。关闭主窗口，从托盘选择「回到主页」，应看到原页面。
2. 再关一次窗口，在另一个终端运行同一条命令。原窗口会重新显示，第二个进程随即退出。
3. 保持后台驻留，执行 `node server.cjs`。此时应提示「资料目录正在使用」。从托盘选择「退出应用」，等第一个终端回到命令提示符，再执行 `node server.cjs`，应看到 Server 的访问地址。

正式打包前，将资料目录改回用户主目录下的路径。若改用图标文件，可以传入 `icon: join(__dirname, 'tray.png')`，记得把 `tray.png` 加入 `packDesktop()` 的 `files`。启用下方的升级功能时，让产品工厂在返回的对象中包含同一份 `tray` 配置。普通关窗不会安装更新。默认调用 `update()` 会完成收尾并退出。要让用户下载后继续使用旧版，可选择[退出时安装](../extensions/updates/desktop.md)。

[查看托盘配置和退出行为](../api/desktop.md#tray)

## 让用户从 App 安装更新 {#upgrade}

要让用户从原图标打开更新后的产品，请为新旧版指定相同的产品标识和资料目录，并交付同一平台、架构和格式的更新包。两版可以使用不同的 Electron。每版产品都用自己包里的 Electron 和 Noyau 运行，用户无需另装 Node.js。

启用升级后，打包时还要编译图形入口。Windows 的两种格式都使用系统自带的 .NET Framework 编译器，Ubuntu 使用 `cc`。解压后可在 `hello/current` 下看到完整的 Electron 和产品文件。如果旧包把 `current` 放在 `resources/app` 里，请先重新打包并部署一次，保留原资料目录。旧入口无法替换自身的 Electron。

### 配置产品工厂

以本页的 `hello` 为例。在 `pack.cjs` 的 `packDesktop()` 选项中加上 `upgrade: { directory: '.hello-noyau' }`。将 `desktop.cjs` 改成下面的工厂函数。原来的问候页面没有业务记录，示例通过产品的读取操作确认空结果。有数据的产品请读取实际记录，并在 `confirm` 中核对迁移后的预期值。

```js [desktop.cjs]
const { dialog } = require('electron')
const { readFileSync } = require('node:fs')
const { dirname } = require('node:path')
const product = require('./product.cjs')
const { version } = require('./package.json')

module.exports = (directory, { format, update }) => ({
  ...product,
  modules: [...product.modules, {
    id: 'hello',
    observable: ['read'],
    operations: { read() { return [] } },
    actions: {
      async install() {
        const { filePaths } = await dialog.showOpenDialog({
          title: '选择来自可信来源的 manifest.json',
          filters: [{ name: '发布清单', extensions: ['json'] }],
        })
        if (!filePaths.length) return '已取消'
        const items = JSON.parse(readFileSync(filePaths[0], 'utf8'))
        const item = items.find(file => file.product === 'hello' && file.format === format)
        if (!item) return '未找到对应格式的更新包'
        update(dirname(filePaths[0]), item)
        return '正在升级'
      },
    },
  }],
  upgrade: {
    version, timeoutMs: 30000,
    read: { module: 'hello', operation: 'read' },
    confirm(actual, previous) {
      return Array.isArray(actual) && actual.length === 0 && previous.length === 0
    },
  },
})
```

### 添加更新按钮

在 `ui/index.html` 的 `</body>` 前加入一个按钮。在 1.0.0 打包后，把问候语和 `package.json` 的产品版本一起改为 1.1.0，另选新输出目录，再运行 `node pack.cjs`。

```html
<button id="install">安装更新</button>
<output id="result"></output>
<script>
  document.querySelector('#install').onclick = async () => {
    const res = await fetch('/api/modules/hello/install', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: 'null',
    })
    document.querySelector('#result').textContent = res.ok ? (await res.json()).data : '升级失败'
  }
</script>
```

### 安装新版并核对

从旧版图标打开 1.0.0，点击「安装更新」，选择自己构建的 1.1.0 目录中的 `manifest.json`。把清单和更新包放在一起。分发时请通过可信渠道取得清单，SHA-256 可以核对文件内容，无法确认清单的来源。

校验通过后，旧版完成在途写入并退出。更新程序会一起切换 Electron、产品代码、页面和依赖，自动打开显示新问候语的窗口。关闭后再双击原图标，仍应看到 1.1.0 的问候语。要核对实际使用的 Electron 版本，可以在主进程读取 `process.versions.electron`，与新清单的 `electronVersion` 比较。

### 平台差异与失败恢复

- Windows 免安装版在原目录切换程序，安装版继续使用原桌面快捷方式。升级时需要为旧版临时副本和解压后的更新包留出磁盘空间。
- Ubuntu 保留 `/opt/hello/hello` 和管理员安装的 `/opt/hello/current/chrome-sandbox`。请将程序解压到上文指定的无空格路径。普通用户首次打开时，框架在该用户的应用数据目录中建立可更新的程序副本。用户目录可以包含空格，后续升级无需改写 `/opt`。
- 新版首次启动失败或 `confirm` 返回 `false` 时，更新程序会恢复原来的程序、Electron 和资料，自动打开旧版并显示失败原因。升级期间请让更新程序正常运行到结束。

## 移动便携目录或打开副本 {#portable}

如果用户要把程序和笔记一起移到同一台电脑的另一个磁盘，可以从第一版起交付便携包。沿用上面的[产品工厂和更新按钮](#upgrade)，将构建脚本改为以下内容。

```js [pack.cjs]
const { packDesktop } = require('@rain-noyau/desktop/pack')
const { version } = require('./package.json')

console.table(packDesktop({
  project: __dirname,
  product: 'hello',
  entry: 'desktop.cjs',
  files: ['product.cjs', 'ui'],
  output: 'dist/portable-' + version,
  upgrade: { portable: true },
}))
```

在项目目录执行 `node pack.cjs`，把压缩包解压到可写位置。从 Windows 的 `hello/program/hello.exe` 或 Ubuntu 的 `hello/program/hello` 打开。Ubuntu 使用无空格路径，保留管理员安装的 `hello/program/chrome-sandbox` 的 root 所有权和 `4755` 权限。仅把权限交给可信的桌面用户，并在移动后重新核对沙箱助手。

| 子目录 | 存放的内容 |
| --- | --- |
| `program` | 启动入口、`current` 下的程序和升级期间的回退文件 |
| `data` | 产品资料、任务进度与待发消息。独立 Server 接管时打开这里 |
| `runtime` | 浏览器资料、Electron 日志、临时文件和下载目录。接入在线更新时可把下载缓存放在 `app.getPath('downloads')` 下 |

先关闭 App 并确认已经退出托盘，等升级或回档结束。如果 Server 正在使用资料，也要先停服。移动或复制整个 `hello` 目录，保留隐藏文件。再从新位置的同一入口打开。

- 旧位置已不再使用时，选择「继续使用原资料」。页面会读回移动前的笔记，后台沿用原进度补跑和投递。
- 要保留两份时，选择「作为副本打开」。编辑副本不会改动原资料。副本的后台工作保持暂停，下次打开时可选择「保持暂停」。核对任务记录和待发消息后再选择「启用后台工作」，以免重复执行或发送。
- 选择「稍后决定」或直接让无确认界面的 Server 接管时，仍可读写资料，后台工作暂停。下次在桌面打开时可以重新选择。通过指向同一实际目录的别名启动仍须取得独占权。

把版本改为 `1.1.0`，再次运行 `node pack.cjs`。从移动后的入口安装新版。若在新版的 `confirm` 中返回 `false`，应回到旧版和配套资料。恢复正常确认逻辑，用新输出目录重新构建并安装。再次从移动后的入口打开，应看到新版。固定安装仍按原路径核对资料，不会改用旁边的 `data` 目录。

在 Noyau 仓库构建完成后，可用 `node --test tests/portable.test.cjs tests/portable-package.cjs` 复验。前者使用可控时钟和模拟渠道验证补跑、暂停和续发，后者生成两个版本的真实桌面包，把目录移到含中文、空格和表情符号的位置，打开副本，再核对拒绝升级和成功升级后的正文与浏览器存储。
