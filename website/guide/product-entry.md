# 接入产品

接着[快速上手](./quick-start.md)中的项目，为页面加上第一个业务操作。操作名为 `info`，返回应用名称。运行后，桌面 App 和浏览器都能从同一个模块读取它。

如果你只运行独立 Server，也可以完成本页的全部步骤。

## 定义业务模块

在 `hello-noyau` 根目录新建 `app.cjs`。模块用 `id` 标识自己，在 `operations` 中声明页面可以调用的操作。

模块运行在 Node.js 端。页面通过请求取得操作的返回值。

```js [app.cjs]
module.exports = {
  id: 'app',
  operations: {
    info() {
      return { name: '我的第一个应用' }
    },
  },
}
```

## 注册到产品入口

将 `product.cjs` 改为下面的内容。`page` 仍指向原来的页面目录，`modules` 现在包含刚定义的模块。

```js [product.cjs]
const { join } = require('node:path')
const app = require('./app.cjs')

module.exports = {
  page: join(__dirname, 'ui'),
  modules: [app],
}
```

## 从页面读取应用名称

将下面的代码加到 `ui/index.html` 的 `</body>` 前。这是一个纯 HTML 项目，页面可以用浏览器自带的 `fetch()` 调用模块。请求使用相对地址，因此同一份代码也能在桌面窗口中运行。

```html
<p id="app-name"></p>
<script type="module">
  const response = await fetch('/api/modules/app/info', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(null),
  })
  if (!response.ok) throw new Error('读取应用名称失败')
  const { data } = await response.json()
  document.querySelector('#app-name').textContent = data.name
</script>
```

退出正在运行的宿主，在项目根目录重新运行 `node server.cjs`。打开终端打印的地址，标题下方应出现「我的第一个应用」。停止 Server 后，用 `pnpm exec electron desktop.cjs` 打开桌面 App，也会看到相同的名称。

这次请求的路径包含模块标识 `app` 和操作名 `info`。请求正文 `null` 表示没有输入，响应的 `data` 则是 `info()` 返回的 `{ name: '我的第一个应用' }`。以后新增操作时，也遵循这套调用方式。

修改 `app.cjs` 或 `product.cjs` 后，需要重新启动运行端才能加载变更。

## 在已有前端项目中使用

如果你的前端已经使用 Vite 等构建工具，可以在前端项目目录安装客户端包：

```sh
pnpm add @rain-noyau/extension-contract@0.1.0
```

然后用 `callOperation()` 代替上面的 `fetch()`：

```js
import { callOperation } from '@rain-noyau/extension-contract/client'

const { data } = await callOperation('app', 'info')
console.log(data.name) // 我的第一个应用
```

构建前端后，将产品入口的 `page` 指向构建输出目录，例如 `join(__dirname, 'dist')`。Noyau 从这个目录提供页面和静态资源。

普通 HTML 页面可以继续使用 `fetch()`。[客户端 API](../api/client.md#call-operation)中的包导入写法需要由构建工具处理。

现在页面已经能调用业务逻辑。接下来，阅读[保存与读取资料](./save-data.md)，让业务模块把内容写入资料目录。
