# 按模块排查本机警告

在[记事页示例](../notepad.md)的副本中，沿用 `server.cjs` 和 `desktop.cjs`。按[本机日志指南](../../extensions/logs/index.md)准备提供 `/logs` 入口的 `@rain-noyau/core` 和同版本运行端，用新的资料目录和日志目录运行。

## 记录两条事件

把产品根目录的 `product.cjs` 改为以下内容。启动时，`scan` 记录检查开始，`inbox` 模拟一次连接超时。页面只能从本机查询。这里特意调小文件上限，方便观察轮转。

```js [product.cjs]
const { join } = require('node:path')
const { createLogsModule } = require('@rain-noyau/core/logs')

function recorder(id, level, message) {
  return {
    id,
    operations: {},
    async background({ call }) {
      await call('logs', 'write', { module: id, level, message })
    },
  }
}

module.exports = {
  page: join(__dirname, 'ui'),
  modules: [
    createLogsModule({
      directory: join(__dirname, 'local-logs'),
      maxBytes: 160,
      maxFiles: 2,
    }),
    recorder('scan', 'info', '开始检查'),
    recorder('inbox', 'warn', '连接收件箱超时'),
  ],
  managementAccess: { logs: { list: 'local' } },
}
```

## 只查看收件箱的警告

用下面的内容替换 `ui/index.html`。

```html [ui/index.html]
<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<title>本机日志</title>
<button>检查收件箱</button>
<pre></pre>
<script type="module">
  const output = document.querySelector('pre')
  document.querySelector('button').onclick = async () => {
    const response = await fetch('/api/modules/logs/list', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ module: 'inbox', level: 'warn' }),
    })
    if (!response.ok) {
      output.textContent = response.status + ' ' + await response.text()
      return
    }
    const { data } = await response.json()
    output.textContent = data.map(row =>
      [new Date(row.time).toLocaleString(), row.module, row.level, row.message].join(' ')
    ).join('\n') || '没有匹配的日志'
  }
</script>
</html>
```

1. 在产品根目录运行 `node server.cjs`，打开终端输出的本机地址。点击「检查收件箱」，应看到一行带时间的 `inbox warn 连接收件箱超时`。
2. 把页面中的查询条件改为 `{}`，刷新再点击。现在还能看到 `scan info 开始检查`。将 `level` 设为 `'error'` 时，页面显示「没有匹配的日志」。
3. 按 `Ctrl+C` 停服，再次运行 `node server.cjs`。查看 `local-logs`，目录中只保留最近两个文件。用空条件查询，只看到这次启动的两条记录。
4. 停服后移除 `managementAccess`，重启再点击。页面显示 403，后台仍可记录事件。

[日志模块 API](../../extensions/logs/api.md) · [HTTP 端点](../../extensions/logs/http.md)
