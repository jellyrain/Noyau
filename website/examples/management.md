# 限制操作权限 {#management}

如果一个操作只能在本机执行，你可以在模块的 `management` 中列出它，再通过产品入口的 `managementAccess` 指定谁可以调用。

先完成[从页面调用业务模块](./product-entry.md)，然后在 `hello-noyau` 目录里继续。

## 将手动检查设为管理操作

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

## 允许本机手动检查

接着在产品入口为 `app.check` 指定 `'local'`。两端共用这一份声明。

```js [product.cjs]
const { join } = require('node:path')
const app = require('./app.cjs')

module.exports = {
  page: join(__dirname, 'ui'),
  modules: [require('./notes.cjs'), app],
  managementAccess: { app: { check: 'local' } },
}
```

重启 Server，从 `127.0.0.1` 打开页面，点击一次后应看到「状态码 200，检查次数 1」。按[配置局域网访问](./lan-access.md)添加验证页并开启共享。访客通过验证后点击同一按钮，会看到「状态码 403」，次数保持不变。即使在本机用局域网地址打开页面，也按访客处理。

退出 Server 后运行 `pnpm exec electron desktop.cjs`。在桌面窗口点击按钮，检查次数也会增加。示例每次重启都从 0 开始。想让两端接着计数，可将检查结果[保存到资料目录](./save-data.md)。

## 允许局域网访客手动检查

将 `'local'` 改为 `'guest'` 并重启后，获准访问产品的访客也可以手动检查。改为 `'background'` 或移除该项授权，页面就不能再触发检查。参阅[管理操作的调用范围](../api/product-entry.md#management-access)。
