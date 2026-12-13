# 打包桌面 App

在目标系统上构建一次，用户就能从解压后的程序或安装生成的桌面快捷方式打开产品。每个桌面包都带有对应架构的 Electron、产品入口、页面和运行依赖。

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

在与目标架构相同的 Windows 或 Ubuntu 24.04 上运行 `node pack.cjs`。使用系统的 `tar`，生成 Windows 安装版时还会调用系统自带的 .NET Framework 编译器。每次构建请指定一个新输出目录。

| 目标系统 | 默认格式 | 用户从哪里打开 |
| --- | --- | --- |
| Windows x64，兼容目标为 Windows 10 22H2 起 | `.zip`、`.exe` | 解压后双击 `hello/hello.exe`，或运行安装包后双击桌面上的 `hello` 快捷方式 |
| Windows 11 ARM64 | `.zip`、`.exe` | 与 Windows x64 相同 |
| Ubuntu 24.04 x64、ARM64 | `.tar.gz` | 管理员解压后，普通用户在文件管理器中打开 `/opt/hello/hello` |

每个入口都应打开显示「你好，Noyau！」的窗口。Windows 安装版默认装到当前用户的 `%LOCALAPPDATA%\Programs\hello`。已有同名目录或快捷方式时，安装程序会提示并停止。只交付免安装版时，在上面的选项里加上 `formats: ['zip']`。

## 核对最终文件

在 Windows x64 上，输出目录中应有 `hello-1.0.0-desktop-windows-x64.zip`、`hello-1.0.0-desktop-windows-x64.exe` 和 `manifest.json`。清单为每个文件记录实际使用的 Noyau 版本及 SHA-256。用 PowerShell 的 `Get-FileHash dist/hello-1.0.0/* -Algorithm SHA256` 或 Ubuntu 的 `sha256sum dist/hello-1.0.0/*.tar.gz` 核对摘要。

Ubuntu 24.04 上，Electron 的沙箱助手 `chrome-sandbox` 需要由 root 持有并保留模式 `4755`。确认归档来源可信、摘要相符且 `/opt/hello` 尚不存在后，在项目根目录让管理员执行以下命令。解压完成后，用普通用户从文件管理器打开程序。

```sh
sudo tar --extract --gzip --keep-old-files --same-permissions --directory /opt --file dist/hello-1.0.0/*.tar.gz
```

在本地 Windows 11 x64、Windows 11 ARM64 或对应架构的 Ubuntu 24.04 上，分别验收每个准备交付的文件。用自己的产品保存一条可识别的内容，关闭窗口，从同一入口重新打开，核对读回值。免安装版和安装版分别记录文件名、摘要、入口和实测结果。

[用最小笔记自动复验](../examples/notes.md#desktop-package) · [打包 API](../api/desktop.md#pack-desktop)
