# 换端后沿用列表排序

在[记事页示例](../notepad.md)的副本中，按[自定义设置指南](../../extensions/settings/index.md)准备含 `/settings` 入口的 `@rain-noyau/core` 和同版本运行端。下面的示例只注册设置模块，请用新的资料目录运行。

## 声明排序并给本机授权

把产品根目录的 `product.cjs` 改为以下内容。两端共用同一份设置声明。允许本机页面读写，局域网访客不能读取或修改设置。

```js [product.cjs]
const { join } = require('node:path')
const { homedir } = require('node:os')
const { createSettingsModule } = require('@rain-noyau/core/settings')

module.exports = {
  page: join(__dirname, 'ui'),
  modules: [createSettingsModule({
    local: { product: 'reader-example', directory: join(homedir(), '.noyau', 'settings') },
    settings: {
      sort: {
        scope: 'data',
        type: 'string',
        default: 'updated',
        validate: value => ['updated', 'title'].includes(value) ? undefined : '请选择标题或更新时间',
      },
      proxy: { scope: 'local', type: 'string', default: 'direct' },
      width: {
        scope: 'desktop', type: 'number', default: 760,
        validate: n => Number.isInteger(n) && n >= 480 && n <= 1920 ? undefined : '窗口宽度超出范围',
      },
      port: {
        scope: 'server', type: 'number', default: 3210,
        validate: n => Number.isInteger(n) && n >= 1024 && n <= 65535 ? undefined : '端口无效',
      },
    },
  })],
  managementAccess: { settings: { get: 'local', set: 'local' } },
}
```

## 用上次的端口和窗口宽度启动 {#startup}

将两个启动脚本替换如下。这里 `product.modules[0]` 是上面注册的设置模块。启动时还没有页面，使用 [readLocal()](../../extensions/settings/api.md#read-local) 取得本机值。它只读取本机设置。

```js [server.cjs]
const { join } = require('node:path')
const { serve } = require('@rain-noyau/server')
const product = require('./product.cjs')

const directory = join(__dirname, 'data')
const port = product.modules[0].readLocal('port', { host: 'server', directory, page: product.page })
serve(product, directory, port).then(server => {
  console.log(server.url)
  process.once('SIGINT', () => server.close())
})
```

```js [desktop.cjs]
const { join } = require('node:path')
const { runDesktop } = require('@rain-noyau/desktop')
const product = require('./product.cjs')

const directory = join(__dirname, 'data')
const width = product.modules[0].readLocal('width', { host: 'desktop', directory, page: product.page })
runDesktop({ ...product, window: { width } }, directory)
```

## 读取和修改设置

把 `ui/index.html` 换成下面的页面。第三个按钮会提交一个不支持的选项，方便核对校验结果。

```html [ui/index.html]
<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<title>列表排序</title>
<p>当前设置 <output></output></p>
<button data-key="sort" value="title">按标题</button>
<button data-key="sort" value="updated">按更新时间</button>
<button data-key="sort" value="other">试试其他排序</button>
<button data-key="proxy" value="system">保存系统代理偏好</button>
<button id="host"></button>
<p role="status"></p>
<script type="module">
  const current = document.querySelector('output')
  const status = document.querySelector('[role=status]')
  const host = document.querySelector('#host')
  const desktop = location.protocol === 'noyau:'
  host.dataset.key = desktop ? 'width' : 'port'
  host.value = desktop ? '800' : '3211'
  host.textContent = desktop ? '下次用 800 宽的窗口' : '下次用端口 3211'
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
    const values = []
    for (const key of ['sort', 'proxy', host.dataset.key]) {
      values.push(key + ' = ' + await call('get', { key }))
    }
    current.textContent = values.join('，')
  }
  await read()
  for (const button of document.querySelectorAll('button')) {
    button.onclick = async () => {
      try {
        const key = button.dataset.key
        const value = button === host ? Number(button.value) : button.value
        await call('set', { key, value })
        status.textContent = '已保存'
      } catch (error) {
        status.textContent = error.message
      }
      await read()
    }
  }
</script>
</html>
```

## 在两个运行端核对

1. 在产品根目录运行 `node server.cjs`，打开终端打印的本机地址。首次运行应显示 `sort = updated，proxy = direct，port = 3210`。
2. 点击「按标题」，看到「已保存」后再点击「试试其他排序」。页面提示 `400 sort：请选择标题或更新时间`，当前排序仍为 `title`。再保存系统代理偏好，将下次启动的端口设为 3211。
3. 按 `Ctrl+C` 停服，再运行 `pnpm exec electron desktop.cjs`。窗口应显示 `sort = title，proxy = system，width = 760`。将下次启动的窗口宽度设为 800，退出后再次运行，窗口应变宽。
4. 退出桌面 App，重新启动 Server。打开终端打印的新地址，端口应为 3211。若该端口已被占用，可临时在 `serve()` 的第三个参数传入 `0`，打开终端打印的地址，修改页面按钮的端口值并重新保存。
5. 停服后，把 `server.cjs` 中的 `'data'` 改为 `'other-data'`，重新启动。新资料应显示 `sort = updated，proxy = system，port = 3211`。示例只记录代理偏好，不会改变网络连接。
6. 停服后从 `managementAccess.settings` 中删去 `set: 'local'`，重新启动 Server。现在本机页面也只能读取。点击「按标题」会得到 403，当前排序仍为 `updated`。

## 迁移排序并恢复默认值 {#migrate}

沿用第 2 步已经保存过 `title` 的资料。停服后把 `server.cjs` 中的目录改回 `'data'`。将 `product.cjs` 中的 `sort` 换成以下声明。这里故意把转换结果写成了 `names`。

```js
sort: {
  scope: 'data',
  type: 'string',
  default: 'updated',
  version: 2,
  migrate: value => value === 'title' ? 'names' : value,
  validate: value => ['updated', 'name'].includes(value) ? undefined : '请选择标题或更新时间',
},
```

把 `managementAccess` 改为下列配置，允许本机页面恢复排序和代理。将页面「按标题」按钮的 `value` 改成 `name`。

```js
managementAccess: {
  settings: { get: 'local', set: 'local', resetData: 'local', resetLocal: 'local' },
},
```

运行 `node server.cjs`，打开本机页面。首次读取失败，浏览器控制台会提示 `400 sort：请选择标题或更新时间`。停服，把 `migrate` 中的 `'names'` 改为 `'name'` 后重启。刷新页面，应显示 `sort = name，proxy = system，port = 3211`。这说明上次转换失败后原值仍在。

在浏览器控制台运行以下代码。

```js
async function reset(operation) {
  const response = await fetch('/api/modules/settings/' + operation, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: 'null',
  })
  return response.ok ? (await response.json()).data : response.status
}

console.log(await reset('resetData'))   // 1
console.log(await reset('resetServer')) // 403
```

刷新页面，排序应恢复为 `updated`，代理和端口保持不变。要同时恢复两端共用的代理，可在刷新前再执行 `await reset('resetLocal')`。下次读取时代理为 `direct`。

[设置声明与模块操作](../../extensions/settings/api.md) · [HTTP 端点](../../extensions/settings/http.md)
