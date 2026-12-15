# 打包独立 Server

把产品入口、页面和运行依赖与 Node.js 打成一个压缩包。用户解压后就能在终端启动 Server，不用安装 Node.js 或下载依赖。Ubuntu 上可以直接在没有图形桌面的环境中运行。

只想分发一个可直接运行的包，完成前三节即可。如果希望以后在原终端更新，请从第一版就按[停服并更新](#upgrade)的方式打包。

## 准备入口

从[快速上手](./quick-start.md)的 `hello-noyau` 根目录开始。确认 `package.json` 里有产品版本，例如 `"version": "1.0.0"`，并在 `dependencies` 中用精确版本声明 `@rain-noyau/server`。

把 `server.cjs` 中的资料目录放在用户主目录里。这样，换一个位置解压后仍能读到同一份资料。入口负责打印本机地址，收到 `Ctrl+C` 后调用 `close()`，等已受理的操作完成并释放资料目录。

```js [server.cjs]
const { homedir } = require('node:os')
const { join } = require('node:path')
const { serve } = require('@rain-noyau/server')
const product = require('./product.cjs')

serve(product, join(homedir(), '.hello-noyau')).then(server => {
  let closing
  const stop = () => { closing ??= server.close() }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  console.log(server.url)
})
```

## 生成压缩包

新建 `pack.cjs`。`entry` 指向刚才的入口，`files` 列出入口用到的本地文件和构建好的页面。运行时要用的 npm 包放进 `dependencies`，打包时会一并收集它们的依赖。

如果你还完成了[保存与读取资料](./save-data.md)，请把 `app.cjs` 和 `notes.cjs` 也加入 `files`。打包示例使用主目录下的 `.hello-noyau`，不会自动导入开发时的 `data`。

::: details 如何减小 Server 包的体积？
如果在快速上手时还安装了桌面端，打包会沿着桌面端的依赖带上 Electron。要缩小 Server 包，可以像[最小笔记](../examples/server-package.md)那样，为两个运行端分别准备 `package.json`，共用同一个产品入口。Server 项目只声明 `@rain-noyau/server` 和产品用到的运行依赖。
:::

```js [pack.cjs]
const { packServer } = require('@rain-noyau/server/pack')

const manifest = packServer({
  project: __dirname,
  product: 'hello',
  entry: 'server.cjs',
  files: ['product.cjs', 'ui'],
  output: 'dist/hello-server-1.0.0',
})
console.table(manifest)
```

在与目标系统和架构匹配的构建机上，使用官方发行的 Node.js 24.15.0 或更高版本运行 `node pack.cjs`。打包使用系统的 `tar`，会把执行这个命令的 Node.js 放进包里。使用原生模块时，请先为这版 Node.js 和目标架构构建模块。每次构建都用一个新的输出目录。

| 目标 | 输出文件 |
| --- | --- |
| Windows x64 | `hello-1.0.0-server-windows-x64.zip` |
| Windows 11 ARM64 | `hello-1.0.0-server-windows-arm64.zip` |
| Ubuntu 24.04 x64 | `hello-1.0.0-server-ubuntu-x64.tar.gz` |
| Ubuntu 24.04 ARM64 | `hello-1.0.0-server-ubuntu-arm64.tar.gz` |

## 解压并启动

将压缩包和同目录的 `manifest.json` 放在一起。在这个目录下打开终端，先核对文件名和 SHA-256 与清单一致，再解压到新位置。下面的命令以 x64 为例，ARM64 请替换文件名中的架构。

::: code-group

```powershell [Windows PowerShell]
Get-FileHash .\hello-1.0.0-server-windows-x64.zip -Algorithm SHA256
Expand-Archive .\hello-1.0.0-server-windows-x64.zip -DestinationPath .
.\hello\serve.cmd
```

```sh [Ubuntu]
sha256sum hello-1.0.0-server-ubuntu-x64.tar.gz
tar -xzf hello-1.0.0-server-ubuntu-x64.tar.gz
./hello/serve
```

:::

终端会打印 `http://127.0.0.1:3210`。沿用快速上手的页面时，在本机浏览器打开该地址，应看到「你好，Noyau！」。在没有桌面的 Ubuntu 上，可以在另一个终端用 `curl http://127.0.0.1:3210` 查看返回的 HTML。回到前台按 `Ctrl+C`，等命令提示符重新出现。

交付前，在每个目标环境解压实际准备交付的文件。用产品页保存一条容易辨认的内容，停服后再次运行同一条启动命令，核对读回值。Windows x64 的兼容目标从 Windows 10 22H2 起，最终文件在本地 Windows 11 x64 上验收。

## 停服并更新 {#upgrade}

要让部署者在原终端更新，请从第一版开始就启用 `upgrade`。下面给「你好，Noyau！」加上升级声明。示例允许空资料，首次启动时通过本机产品接口读取一个空列表。已有业务数据的产品应[读取升级前保存的内容](./upgrade.md)，并按迁移规则核对结果。

### 声明新版要读取的内容

新建 `release.cjs`，导出一个返回产品入口的函数。准备更新时框架也会调用这个函数，请不要在其中启动服务。

```js [release.cjs]
const product = require('./product.cjs')
const { version } = require('./package.json')

module.exports = () => ({
  ...product,
  modules: [...product.modules, {
    id: 'greeting',
    observable: ['list'],
    operations: { list() { return [] } },
  }],
  upgrade: {
    version, timeoutMs: 30000,
    read: { module: 'greeting', operation: 'list' },
    confirm(actual, previous) {
      return Array.isArray(actual) && !actual.length && previous.length === 0
    },
  },
})
```

### 生成两个版本

用下面的脚本打包。先将 `package.json` 中的 `version` 设为 `1.0.0`，运行 `node pack.cjs`。再改为 `1.1.0`，重新运行同一条命令。

```js [pack.cjs]
const { packServer } = require('@rain-noyau/server/pack')
const { version } = require('./package.json')

packServer({
  project: __dirname,
  product: 'hello',
  entry: 'release.cjs',
  files: ['product.cjs', 'ui'],
  upgrade: { directory: '.hello-noyau' },
  output: 'dist/' + version,
})
```

### 停服、更新并重启

在 `dist` 下操作。只解压旧版到新目录，保留 `1.1.0` 中的压缩包及可信的 `manifest.json`。以下命令以 x64 为例，请逐条执行。

::: code-group

```powershell [Windows PowerShell]
Expand-Archive .\1.0.0\hello-1.0.0-server-windows-x64.zip -DestinationPath .
.\hello\serve.cmd
# 按 Ctrl+C，看到「已停服」并回到提示符后继续
.\hello\update.cmd .\1.1.0\manifest.json
.\hello\serve.cmd
```

```sh [Ubuntu]
tar -xzf 1.0.0/hello-1.0.0-server-ubuntu-x64.tar.gz
./hello/serve
# 按 Ctrl+C，看到「已停服」并回到提示符后继续
./hello/update 1.1.0/manifest.json
./hello/serve
```

:::

第一次启动会绑定用户主目录下的 `.hello-noyau`。停服时 Server 等待在途写入结束并释放目录。`update` 校验更新包的 SHA-256、目标平台和版本，再用包中的 Node.js 检查产品声明。命令返回时端口仍然关闭。最后一次 `serve` 才切换程序，日志应包含 `hello 1.1.0`、升级成功、实际资料目录和资料版本。此时打开原地址，仍能看到问候语。

### 更新失败怎么办？

| 终端中的情况 | 接下来怎么做 |
| --- | --- |
| `update` 提示资料目录正在使用 | 关闭占用它的 Server 或桌面 App，再运行 `update`。 |
| 更新失败或准备时中断 | 运行原 `serve` 命令，核对日志中的失败阶段、旧版和原资料。 |
| 新版首次启动明确失败 | 保持终端打开，框架会自动恢复旧程序和升级前的资料并提供服务。 |
| 首次启动时强退 | 再次运行原 `serve` 命令。记下成功前中断会恢复旧版，记下成功后中断会继续使用新版并清理回退副本和缓存。 |

程序目录需要可写，并且与资料目录分开。请将下载的文件放在程序目录以外，保留原启动脚本和自带的 Node.js。后续更新会一起切换产品和它配套的 Node.js。回档时，即使更新包缓存仍被占用，旧版也能恢复服务。只有再次运行 `update` 才会重试，升级成功后框架会一并清理缓存。

[用最小笔记自动复验](../examples/server-package.md) · [packServer() API](../api/server.md#pack-server)
