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

## 限制手动检查的调用范围 {#management}

假设你希望所有能打开产品的用户都能查看检查次数，只有桌面用户和独立 Server 本机用户可以手动检查。先把 `app.cjs` 改成下面的内容。示例用本次启动以来的检查次数展示调用结果。

```js [app.cjs]
let checks = 0

module.exports = {
  id: 'app',
  management: ['check'],
  operations: {
    info() { return { name: '我的第一个应用', checks } },
    check() { return ++checks },
  },
}
```

模块用 `management` 标记需要授权的操作。先保留原来的 `product.cjs`，在 `ui/index.html` 的 `</body>` 前加入以下代码。

```html [ui/index.html]
<button id="check">手动检查</button>
<output id="checks"></output>
<script type="module">
  const output = document.querySelector('#checks')
  function call(name) {
    return fetch('/api/modules/app/' + name, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'null',
    })
  }
  document.querySelector('#check').onclick = async () => {
    const result = await call('check')
    const { data } = await (await call('info')).json()
    output.textContent = '状态码 ' + result.status + '，检查次数 ' + data.checks
  }
</script>
```

重新运行 `node server.cjs`。从本机打开产品，点击「手动检查」，应看到「状态码 403，检查次数 0」。这时只有[后台任务](../api/module-runtime.md#module-background)可以调用 `check`，普通读取操作 `info` 仍可用。

接着在产品入口为 `app.check` 指定 `'local'`。两端共用这一份声明。

```js [product.cjs]
const { join } = require('node:path')
const app = require('./app.cjs')

module.exports = {
  page: join(__dirname, 'ui'),
  modules: [app],
  managementAccess: { app: { check: 'local' } },
}
```

重启 Server，从 `127.0.0.1` 打开页面，点击一次后应看到「状态码 200，检查次数 1」。按[配置局域网访问](./lan-access.md)添加验证页并开启共享。访客通过验证后点击同一按钮，会看到「状态码 403」，次数保持不变。即使在本机用局域网地址打开页面，也按访客处理。

退出 Server 后运行 `pnpm exec electron desktop.cjs`。在桌面窗口点击按钮，检查次数也会增加。示例每次重启都从 0 开始。想让两端接着计数，可将检查结果[保存到资料目录](./save-data.md)。

将 `'local'` 改为 `'guest'` 并重启后，获准访问产品的访客也可以手动检查。改为 `'background'` 或移除该项授权，页面就不能再触发检查。参阅[管理操作的调用范围](../api/product-entry.md#management-access)。
