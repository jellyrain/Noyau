# 快速上手

从空目录开始，写一个 HTML 页面，用独立 Server 在浏览器里显示「你好，Noyau！」。也可以[在桌面窗口中打开同一页](#在桌面窗口打开)。

**准备工作**　你需要 Node.js 24.15.0 或更高版本和 pnpm。只运行 Server 时可以跳过 Electron。

## 创建项目

在存放项目的位置打开终端，创建项目并安装独立 Server。

```sh
mkdir hello-noyau
cd hello-noyau
pnpm init
pnpm add --save-exact @rain-noyau/server@0.6.0
mkdir ui
```

接下来的命令都在 `hello-noyau` 目录执行。你会依次创建以下文件。

```text
hello-noyau/
├─ ui/
│  └─ index.html   页面
├─ product.cjs     两端共用的产品入口
├─ server.cjs      在浏览器中打开
└─ desktop.cjs     在桌面窗口中打开（可选）
```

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

## 指定产品入口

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
})
```

```sh
node server.cjs
```

打开终端打印的地址，默认是 `http://127.0.0.1:3210`。看到「你好，Noyau！」就表示独立 Server 已经加载了你的页面。

如果只需要浏览器，可以直接[为页面添加业务操作](./product-entry.md)。

## 在桌面窗口打开（可选） {#在桌面窗口打开}

先在运行 Server 的终端按 `Ctrl+C`，等终端回到命令提示符。两端将轮流使用同一个 `data` 目录。

::: tip 提示「资料目录正在使用」怎么办？
退出占用 `data` 的 Server 或桌面 App，等它完成已受理的操作后重试。通过符号链接指向同一目录时，也需要先退出。
:::

在有图形桌面的计算机上，安装桌面宿主及其匹配的 Electron 运行时。

```sh
pnpm add --save-exact @rain-noyau/desktop@0.6.0
pnpm add -D --save-exact electron@45.5.0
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

桌面窗口里应出现同一句「你好，Noyau！」。关掉窗口即可退出应用。

## 下一步

接下来，[让页面从业务模块读取应用名称](./product-entry.md)，再[保存一段文字并在另一端读回](./save-data.md)。
