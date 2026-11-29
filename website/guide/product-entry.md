# 接入产品

接着[快速上手](./quick-start.md)中的项目，为页面加上第一个业务操作。操作名为 `info`，返回应用名称。运行后，桌面 App 和浏览器都能从同一个模块读取它。

## 定义业务模块

在 `hello-noyau` 根目录新建 `app.cjs`。模块用 `id` 标识自己，在 `operations` 中声明页面可以调用的操作。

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

如果你的前端已经使用构建工具，可以在前端项目目录运行 `pnpm add @rain-noyau/extension-contract@0.2.0`，再通过客户端调用同一操作。[查看 callOperation() 的用法](../api/framework.md#call-operation)
