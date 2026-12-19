# 换端后沿用列表排序

在[记事页示例](../notepad.md)的副本中沿用 `server.cjs` 和 `desktop.cjs`，按[自定义设置指南](../../extensions/settings/index.md)准备含 `/settings` 入口的 `@rain-noyau/core` 和同版本运行端。下面的示例只注册设置模块，请用新的资料目录运行。

## 声明排序并给本机授权

把产品根目录的 `product.cjs` 改为以下内容。两端共用同一份设置声明。允许本机读写，获准访问独立 Server 的局域网访客只能读取。

```js [product.cjs]
const { join } = require('node:path')
const { createSettingsModule } = require('@rain-noyau/core/settings')

module.exports = {
  page: join(__dirname, 'ui'),
  modules: [createSettingsModule({
    settings: {
      sort: {
        scope: 'data',
        type: 'string',
        default: 'updated',
        validate: value => ['updated', 'title'].includes(value) ? undefined : '请选择标题或更新时间',
      },
    },
  })],
  managementAccess: { settings: { get: 'guest', set: 'local' } },
}
```

## 读取和修改排序

把 `ui/index.html` 换成下面的页面。第三个按钮会提交一个不支持的选项，方便核对校验结果。

```html [ui/index.html]
<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<title>列表排序</title>
<p>当前排序 <output></output></p>
<button value="title">按标题</button>
<button value="updated">按更新时间</button>
<button value="other">试试其他排序</button>
<p role="status"></p>
<script type="module">
  const current = document.querySelector('output')
  const status = document.querySelector('[role=status]')
  async function call(operation, input) {
    const response = await fetch('/api/modules/settings/' + operation, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
    if (!response.ok) throw new Error(response.status + ' ' + await response.text())
    return (await response.json()).data
  }
  async function read() {
    current.textContent = await call('get', { key: 'sort' })
  }
  await read()
  for (const button of document.querySelectorAll('button')) {
    button.onclick = async () => {
      try {
        current.textContent = await call('set', { key: 'sort', value: button.value })
        status.textContent = '已保存'
      } catch (error) {
        status.textContent = error.message
        await read()
      }
    }
  }
</script>
</html>
```

## 在两个运行端核对

1. 在产品根目录运行 `node server.cjs`，打开终端打印的本机地址。当前排序应为 `updated`。
2. 点击「按标题」，看到「已保存」后再点击「试试其他排序」。页面提示 `400 sort：请选择标题或更新时间`，当前排序仍为 `title`。
3. 按 `Ctrl+C` 停服，再运行 `pnpm exec electron desktop.cjs`。窗口应显示 `title`。点击「按更新时间」，保存后退出桌面 App。重新启动 Server 并刷新页面，应看到 `updated`。
4. 停服后从 `managementAccess.settings` 中删去 `set: 'local'`，重新启动 Server。现在本机页面也只能读取。点击「按标题」会得到 403，当前排序仍为 `updated`。

[设置声明与模块操作](../../extensions/settings/api.md) · [HTTP 端点](../../extensions/settings/http.md)
