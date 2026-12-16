# 在桌面 App 选择安装时机

用两个真实的桌面包试一次。用户下载新版后，可以立即重启，也可以先关闭窗口，让 App 继续在托盘中运行，等真正退出时再安装。

## 准备可升级的便携包

从[快速上手](../../guide/quick-start.md)中的桌面项目开始。保留原来的 `product.cjs`，使用[便携目录示例](../../guide/desktop-package.md#portable)中的 `pack.cjs`。在项目目录安装与桌面宿主同版本的 [Updates](./index.md) 扩展包。

用下面的产品工厂替换 `desktop.cjs`。把启动器传入的 `update` 交给更新模块，在产品入口只为本机页面授权。这个示例没有业务记录，读回的是空列表。请在实际产品中[读取原资料并核对迁移结果](../../api/launcher.md#upgrade-declaration)。

```js [desktop.cjs]
const { app, nativeImage } = require('electron')
const { createUpdatesModule, manifestSource } = require('@rain-noyau/updates')
const product = require('./product.cjs')
const { version } = require('./package.json')

module.exports = (directory, { format, update }) => ({
  ...product,
  modules: [...product.modules, {
    id: 'hello',
    observable: ['read', 'version'],
    operations: { read: () => [], version: () => version },
  }, createUpdatesModule({
    product: 'hello', version, format, install: update,
    source: manifestSource('http://127.0.0.1:45211/manifest.json'),
    directory: app.getPath('downloads'),
  })],
  managementAccess: {
    updates: { check: 'local', download: 'local', status: 'local', install: 'local' },
  },
  tray: {
    icon: nativeImage.createFromBitmap(
      Buffer.alloc(16 * 16 * 4, Buffer.from([79, 171, 53, 255])),
      { width: 16, height: 16 },
    ),
  },
  upgrade: {
    version, timeoutMs: 30000,
    read: { module: 'hello', operation: 'read' },
    confirm: (actual, previous) => actual.length === 0 && previous.length === 0,
  },
})
```

## 下载并选择安装时机

替换 `ui/index.html`。只有在下载完成并通过校验后，页面才显示安装按钮。提交前请保存当前编辑的内容。

```html [ui/index.html]
<!doctype html>
<meta charset="utf-8">
<p id="version"></p>
<button id="download">检查并下载</button>
<div id="choice" hidden>
  <button data-when="now">立即安装</button>
  <button data-when="onExit">退出时安装</button>
</div>
<output></output>
<script>
  const output = document.querySelector('output')
  const choice = document.querySelector('#choice')
  async function call(path, input = null) {
    const response = await fetch('/api/modules/' + path, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    })
    if (!response.ok) throw new Error(await response.text())
    return (await response.json()).data
  }
  call('hello/version').then(value => {
    document.querySelector('#version').textContent = value
  })
  document.querySelector('#download').onclick = async () => {
    choice.hidden = true
    let result = await call('updates/check')
    if (result.status === 'available') result = await call('updates/download')
    while (result.status === 'downloading') {
      output.textContent = '正在下载…'
      await new Promise(resolve => setTimeout(resolve, 300))
      result = await call('updates/status')
    }
    output.textContent = result.reason || result.status
    choice.hidden = result.status !== 'ready' || !!result.when
  }
  for (const button of choice.querySelectorAll('button')) {
    button.onclick = async () => {
      try {
        const { when } = await call('updates/install', { when: button.dataset.when })
        choice.hidden = true
        output.textContent = when === 'onExit' ? '退出后安装' : '正在退出…'
      } catch (error) {
        output.textContent = error.message
      }
    }
  }
</script>
```

## 用本机更新源试用

在项目根目录将 `package.json` 的 `version` 设为 `1.0.0`，运行 `node pack.cjs`。再把版本改为 `1.1.0`，重新运行打包命令。在项目根目录新建下面的文件，启动 `node releases.cjs`，只提供第二次构建的清单和包。若运行过[检查与下载示例](./index.md)，请先关闭模拟更新源。

```js [releases.cjs]
const { createServer } = require('node:http')
const { createReadStream } = require('node:fs')
const { join } = require('node:path')
const folder = join(__dirname, 'dist/portable-1.1.0')
const [item] = require(join(folder, 'manifest.json'))

createServer((request, response) => {
  if (request.url === '/manifest.json') response.end(JSON.stringify([item]))
  else if (request.url === '/' + item.file) createReadStream(join(folder, item.file)).pipe(response)
  else response.writeHead(404).end()
}).listen(45211, '127.0.0.1')
```

1. 解压 `dist/portable-1.0.0` 中的包，按[便携目录说明](../../guide/desktop-package.md#portable)打开。页面显示 `1.0.0`。点击「检查并下载」，看到 `ready` 后点击「退出时安装」。
2. 关闭主窗口，从托盘点「打开」。页面仍显示 `1.0.0`，已启用的后台任务仍能工作。从托盘点「退出」，等写入和任务收尾。新窗口应显示 `1.1.0`，再次从原入口打开仍是新版。
3. 退出 App。把同一份原始 `1.0.0` 压缩包解压到另一个空目录，从那里启动。重新下载后点「立即安装」，无需操作托盘就会重启到 `1.1.0`。

发布时请固定可信的 HTTPS 更新源，避免页面指定来源、目录或摘要。若安装时文件已损坏，旧程序会保留，重新检查并下载即可。新版在主窗口读回、产品确认和框架记录升级成功前只允许读取。若新版确认失败或在确认前强退，更新程序会从原入口恢复旧版和配套资料。升级成功后再强退，重开时沿用新版和已保存的内容。

在 Noyau 仓库完成构建后，可以运行 `node --test tests/desktop-install-package.cjs`。测试用真实便携包和本机更新源核对两种安装时机、在途写入、任务标识、发送回执和回档后的笔记内容。

[模块操作](./api.md#模块操作) · [页面请求](./http.md) · [桌面产品工厂](../../api/desktop.md#desktop-update)
