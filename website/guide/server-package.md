# 打包独立 Server

把产品入口、页面和运行依赖与 Node.js 打成一个压缩包。用户解压后就能在终端启动 Server，不用安装 Node.js 或下载依赖。Ubuntu 上可以直接在没有图形桌面的环境中运行。

## 准备入口

接着[快速上手](./quick-start.md)的 `hello-noyau` 示例，在项目根目录操作。确认 `package.json` 里有产品版本，例如 `"version": "1.0.0"`，并在 `dependencies` 中用精确版本声明 `@rain-noyau/server`。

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

如果在快速上手时还安装了桌面端，打包会沿着桌面端的依赖带上 Electron。要缩小 Server 包，可以像[最小笔记](../examples/notes.md#server-package)那样，为两个运行端分别准备 `package.json`，共用同一个产品入口。Server 项目只声明 `@rain-noyau/server` 和产品用到的运行依赖。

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

在 Windows PowerShell 中运行以下命令。

```powershell
Get-FileHash .\hello-1.0.0-server-windows-x64.zip -Algorithm SHA256
Expand-Archive .\hello-1.0.0-server-windows-x64.zip -DestinationPath .
.\hello\serve.cmd
```

在 Ubuntu 上运行以下命令。

```sh
sha256sum hello-1.0.0-server-ubuntu-x64.tar.gz
tar -xzf hello-1.0.0-server-ubuntu-x64.tar.gz
./hello/serve
```

终端会打印 `http://127.0.0.1:3210`。从本机浏览器打开该地址，应看到「你好，Noyau！」。在没有桌面的 Ubuntu 上，可以在另一个终端用 `curl http://127.0.0.1:3210` 查看返回的 HTML。回到前台按 `Ctrl+C`，等命令提示符重新出现。

交付前，在每个目标环境解压实际准备交付的文件。用产品页保存一条容易辨认的内容，停服后再次运行同一条启动命令，核对读回值。Windows x64 的兼容目标从 Windows 10 22H2 起，最终文件在本地 Windows 11 x64 上验收。

[用最小笔记自动复验](../examples/notes.md#server-package) · [packServer() API](../api/server.md#pack-server)
