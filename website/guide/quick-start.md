# 快速上手

从一个空目录开始，用 Noyau 打开你自己的第一个页面。先在浏览器里运行它，再用同一份产品入口打开桌面窗口。

## 创建项目

准备好 Node.js 24.15.0 或更高版本和 pnpm。在准备存放项目的位置打开终端，创建项目并安装独立 Server。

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
  console.log(server.url)
  process.once('SIGINT', () => server.close())
})
```

```sh
node server.cjs
```

打开终端打印的地址，默认是 `http://127.0.0.1:3210`。看到「你好，Noyau！」就表示独立 Server 已经加载了你的页面。

## 在桌面窗口打开

如果也要运行桌面 App，先在 Server 的终端按 `Ctrl+C`，让它释放资料目录。在有图形桌面的计算机上，安装桌面宿主及其匹配的 Electron 运行时。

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

桌面窗口里应出现同一句「你好，Noyau！」。接下来，可以[为这个页面接入业务模块](./product-entry.md)。
