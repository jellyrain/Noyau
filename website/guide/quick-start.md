# 快速上手

从一个空目录开始，用 Noyau 打开你自己的第一个页面。先在浏览器里运行它，再用同一份产品入口打开桌面窗口。

## 创建项目

准备好 Node.js 24.15.0 或更高版本和 pnpm。在准备存放项目的位置打开终端，创建项目并安装独立 Server。

本页使用普通 HTML 和 CommonJS（`.cjs`）文件，无需构建前端。想先运行已有的 Vue 或 React 应用，可以直接阅读[最小笔记示例](../examples/notes.md)。

```sh
mkdir hello-noyau
cd hello-noyau
pnpm init
pnpm add @rain-noyau/server@0.1.0
mkdir ui
```

接下来的命令都在 `hello-noyau` 目录执行。

## 写一个页面

新建 `ui/index.html`。普通 HTML 就能作为 Noyau 的产品页面。

```html [ui/index.html]
<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8">
    <title>我的第一个应用</title>
  </head>
  <body>
    <h1>你好，Noyau！</h1>
  </body>
</html>
```

在项目根目录新建 `product.cjs`，把页面目录交给 Noyau。这个页面只显示一行文字，业务模块列表可以先留空。

```js [product.cjs]
const { join } = require('node:path')

module.exports = {
  page: join(__dirname, 'ui'),
  modules: [],
}
```

## 在浏览器里打开

新建 `server.cjs`，把产品入口和资料目录传给 `serve()`。框架会在首次启动时创建 `data` 目录。

```js [server.cjs]
const { join } = require('node:path')
const { serve } = require('@rain-noyau/server')
const product = require('./product.cjs')

serve(product, join(__dirname, 'data')).then(server => {
  let closing
  const stop = () => { closing ??= server.close() }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  console.log(server.url)
}).catch(error => {
  console.error(error)
  process.exitCode = 1
})
```

```sh
node server.cjs
```

打开终端打印的地址，默认是 `http://127.0.0.1:3210`。看到「你好，Noyau！」就表示独立 Server 已经加载了你的页面。

## 在桌面窗口打开

如果也要运行桌面 App，先在 Server 的终端按 `Ctrl+C`。Server 会停止接收新写入，等已受理的操作完成后释放资料目录。终端回到命令提示符后，就可以用桌面 App 打开同一份资料。

在有图形桌面的计算机上，安装桌面宿主及其匹配的 Electron 运行时。

```sh
pnpm add @rain-noyau/desktop@0.1.0
pnpm add -D electron@45.5.0
pnpm exec install-electron
```

新建 `desktop.cjs`，导入刚才的产品入口。

```js [desktop.cjs]
const { join } = require('node:path')
const { runDesktop } = require('@rain-noyau/desktop')
const product = require('./product.cjs')

runDesktop(product, join(__dirname, 'data'))
```

```sh
pnpm exec electron desktop.cjs
```

桌面窗口里应出现同一句「你好，Noyau！」。关闭窗口后，也可以再次运行 `node server.cjs` 回到浏览器。

::: tip 提示资料目录被占用？
请先退出正在使用 `data` 的 Server 或桌面 App，等它完全退出后重试。两端可以轮流使用同一目录。
:::

## 项目结构

完成本页后，项目中主要有以下文件。`node_modules` 和 pnpm 生成的文件未列出。

```text
hello-noyau/
├─ ui/
│  └─ index.html   页面
├─ product.cjs    共用的产品入口
├─ server.cjs     独立 Server 的启动脚本
├─ desktop.cjs    桌面 App 的启动脚本（可选）
└─ data/          启动时自动创建的资料目录
```

接下来，阅读[接入产品](./product-entry.md)，为页面加上第一个业务操作。后续示例都沿用这里的项目目录和启动脚本。
