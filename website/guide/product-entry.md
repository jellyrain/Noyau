# 从页面调用业务模块 {#接入产品}

让页面在标题下方显示「我的第一个应用」。名称由 `app` 模块的 `info` 操作返回，两端都能调用它。

沿用[快速上手](./quick-start.md)的 `hello-noyau` 项目。已有前端项目也可以直接使用构建输出，保留自己的页面和构建命令。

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

将 `product.cjs` 改为下面的内容。`page` 指向包含 `index.html` 的目录，`modules` 注册刚才定义的模块。

```js [product.cjs]
const { join } = require('node:path')
const app = require('./app.cjs')

module.exports = {
  page: join(__dirname, 'ui'),
  modules: [app],
}
```

如果已有 Vue 或 React 项目，先构建前端。假设构建结果在项目根目录的 `dist` 下，把 `page` 改成 `join(__dirname, 'dist')`。两个启动脚本仍然加载 `product.cjs`。

## 从页面读取应用名称

页面通过模块标识 `app` 和操作名 `info` 发起请求。按你的项目选择一种写法。

- **普通 HTML**　在 `ui/index.html` 的 `</body>` 前加入下面的 HTML。
- **使用构建工具**　在前端项目目录安装客户端包，再把第二个示例中的代码加到前端入口并重新构建。

::: details 在使用构建工具的项目中安装客户端
```sh
pnpm add --save-exact @rain-noyau/extension-contract@0.6.0
```
:::

::: code-group

```html [普通 HTML]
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

```js [使用构建工具]
import { callOperation } from '@rain-noyau/extension-contract/client'

const { data } = await callOperation('app', 'info')
const name = document.createElement('p')
name.textContent = data.name
document.body.append(name)
```

:::

两种写法都使用相对地址。请从 Noyau 提供的地址打开页面。

## 查看结果

退出正在运行的应用，在项目根目录运行 `node server.cjs`。打开终端打印的地址，标题下方应出现「我的第一个应用」。停止 Server 后，运行 `pnpm exec electron desktop.cjs`，桌面窗口也会显示相同的名称。

接下来可以[保存和读取一段文字](./save-data.md)。要查请求参数和错误处理，请看 [callOperation()](../api/client.md#call-operation) 或 [HTTP 端点](../api/http/modules.md#call-operation)。
