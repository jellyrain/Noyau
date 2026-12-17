# 从页面调用业务模块 {#接入产品}

给[记事页](./notepad.md)的记事页加一个按钮。点击「读取应用名称」时，页面向运行端请求名称，并在按钮旁显示「我的第一个应用」。

下面使用普通 HTML。如果你的页面由构建工具生成，请看[接入 Vue 或 React 项目](./frontend.md)。

## 定义业务模块

在 `hello-noyau` 根目录新建 `app.cjs`。把想让页面调用的函数放在 `operations` 里。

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

这里的 `app` 是**模块标识**，`info` 是**操作名**。页面稍后会用到这两个名字。

## 注册到产品入口

打开 `product.cjs`，导入 `app` 并把它加到 `modules` 中。原来的 `notes` 继续负责保存笔记。

```js [product.cjs] {3,7}
const { join } = require('node:path')
const notes = require('./notes.cjs')
const app = require('./app.cjs')

module.exports = {
  page: join(__dirname, 'ui'),
  modules: [notes, app],
}
```

## 从页面读取应用名称

在 `ui/index.html` 的 `</body>` 前加入以下代码。请求路径最后两段就是刚才写的 `app` 和 `info`。

```html [ui/index.html]
<button id="info">读取应用名称</button>
<output id="app-name"></output>
<script type="module">
  const name = document.querySelector('#app-name')
  document.querySelector('#info').onclick = async () => {
    const response = await fetch('/api/modules/app/info', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'null',
    })
    if (!response.ok) {
      name.textContent = '读取失败，状态码 ' + response.status
      return
    }
    const { data } = await response.json()
    name.textContent = data.name
  }
</script>
```

`info()` 不需要参数，所以请求正文是 JSON 值 `null`。操作的返回值在响应的 `data` 字段中。你可以在浏览器开发者工具的「网络」面板里看到它。

## 查看结果

按 `Ctrl+C` 停止原来的 Server，在项目根目录重新运行 `node server.cjs`。刷新页面，点击「读取应用名称」，按钮旁应出现「我的第一个应用」。试着在 `app.cjs` 里改一下名称，重启 Server 后再点一次。

如果页面显示 `404`，先检查 `modules` 里有没有 `app`，再对照请求路径检查模块标识和操作名。其他状态码见[业务模块 HTTP 端点](../api/http/modules.md#call-operation)。

## 下一步

- [保存与读取资料](./save-data.md)介绍如何把页面输入传给操作，并在重启后读回来。
- <span id="management"></span>[限制操作权限](./management.md)演示如何让所有人都能查看结果，只有本机用户能手动检查。
