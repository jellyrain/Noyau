# 在桌面 App 和独立 Server 检查更新

用户可以在页面检查新版、开始下载和查看进度。配置定时检查后，独立 Server 在没有浏览器连接时也能检查。下载完成后，用户仍在使用原来的程序。如果已有可升级桌面包，可以接着[选择立即安装或退出时安装](./desktop-update.md)。

## 准备本机更新源

沿用[记事页](../notepad.md)中的 `server.cjs` 和 `desktop.cjs`。在项目根目录安装与宿主版本一致的扩展包。

```sh
pnpm add --save-exact @rain-noyau/updates@0.7.1
```

在项目根目录创建 `feed.cjs`。示例用一段文字模拟两个运行端的更新包，只用来验证匹配和下载，请勿安装。

```js [feed.cjs]
const { createHash } = require('node:crypto')
const { createServer } = require('node:http')
const platform = process.platform === 'win32' ? 'windows' : 'ubuntu'
const format = platform === 'windows' ? 'zip' : 'tar.gz'
const arch = process.arch
const content = Buffer.from('演示数据')
const sha256 = createHash('sha256').update(content).digest('hex')
const items = ['server', 'desktop'].map(runtime => ({
  product: 'hello', version: '1.1.0', runtime, platform, arch, format, sha256,
  file: ['hello', '1.1.0', runtime, platform, arch].join('-') + '.' + format,
  noyauVersion: '0.7.1',
  ...(runtime === 'desktop' ? { electronVersion: '45.5.0' } : { nodeVersion: process.versions.node }),
}))

createServer((request, response) => {
  if (request.url === '/manifest.json') {
    console.log('收到更新检查')
    response.end(JSON.stringify(items))
  } else if (items.some(item => request.url === '/' + item.file)) {
    response.writeHead(200, { 'Content-Length': content.length })
    response.write(content.subarray(0, 3))
    setTimeout(() => response.end(content.subarray(3)), 1500)
  } else response.writeHead(404).end()
}).listen(45211, '127.0.0.1')
```

运行 `node feed.cjs`，保持终端打开。正式分发时将[桌面打包](../pack-desktop.md)或 [Server 打包](../pack-server.md)产生的 `manifest.json` 和文件发布到可信的 HTTPS 目录。合并多个目标时，将各份清单中的条目放在同一个数组中。SHA-256 只能核对文件与清单是否一致，请由产品固定可信的清单来源。

## 注册更新模块

用下面的内容替换 `product.cjs`。下载文件放在用户主目录下，与项目和产品资料分开。示例只允许本机入口发起操作并读取结果。

```js [product.cjs]
const { homedir } = require('node:os')
const { join } = require('node:path')
const { createUpdatesModule, manifestSource } = require('@rain-noyau/updates')

const updates = createUpdatesModule({
  product: 'hello',
  version: '1.0.0',
  source: manifestSource('http://127.0.0.1:45211/manifest.json'),
  intervalMs: 60_000,
  programDirectory: __dirname,
  directory: join(homedir(), '.hello-downloads'),
})

module.exports = {
  page: join(__dirname, 'ui'),
  modules: [updates],
  managementAccess: { updates: { check: 'local', download: 'local', status: 'local' } },
}
```

正式接入时，传入与打包时相同的产品标识和当前产品版本。Windows 安装版请在桌面入口把启动器提供的 `format` 传给更新模块。

## 在页面显示进度

用下面的内容替换 `ui/index.html`。下载请求返回后，页面可以继续处理其他操作。

```html [ui/index.html]
<!doctype html>
<meta charset="utf-8">
<button id="check">检查更新</button>
<button id="download" disabled>下载</button>
<pre></pre>
<script>
  const output = document.querySelector('pre')
  const button = document.querySelector('#download')
  async function show(name) {
    const response = await fetch('/api/modules/updates/' + name, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: 'null',
    })
    if (!response.ok) {
      output.textContent = await response.text()
      return
    }
    const { data } = await response.json()
    output.textContent = JSON.stringify(data, null, 2)
    button.disabled = data.status !== 'available'
    if (['checking', 'downloading'].includes(data.status)) {
      setTimeout(() => show('status'), 250)
    }
  }
  document.querySelector('#check').onclick = () => show('check')
  button.onclick = () => show('download')
  show('status')
</script>
```

1. 在另一个终端运行 `node server.cjs`，等待一分钟。即使没有打开浏览器，更新源也会打印「收到更新检查」。
2. 打开 Server 打印的地址。点击「检查更新」，页面显示 `available` 和 `1.1.0`。点击「下载」，先看到 `received` 为 3，随后看到 `ready` 和本地清单路径。清单中只有匹配当前平台的 Server 文件。
3. 按 `Ctrl+C` 停止 Server，运行 `pnpm exec electron desktop.cjs`。重复上述操作，新清单中的 `runtime` 为 `desktop`。两次下载都不会切换程序。
4. 将 `feed.cjs` 中的 `response.end(content.subarray(3))` 改成 `response.destroy()`，重启更新源，再次检查并下载。页面显示 `failed` 和中断提示，仍可继续检查。

## 安排 Server 停服时间

`status` 操作返回的 `canUpdateInPlace` 表示当前安装是否支持原地升级。以上示例直接运行脚本，下载完成后仍为 `false`。要让部署者在原终端安装，请从首版开始[打包带更新命令的独立 Server](../pack-server.md#online)。下载完成不会关闭监听、启动新版或改变资料。

## 使用 GitHub Releases

将 `manifest.json` 和对应发布包一起上传到同一个公开的正式 Release。导入 `githubReleases` 后，把示例的 `source` 替换为 `githubReleases('组织名/仓库名')`，填写实际的仓库标识。扩展根据 [GitHub 的发布列表和附件](https://docs.github.com/en/rest/releases/releases#list-releases)查找配对的文件，跳过草稿和预发布版本。

[方法与模块操作](../../extensions/updates/api.md) · [HTTP 端点](../../extensions/updates/http.md)


## 用 curl 核对下载状态

按本页步骤启动更新源和 Server，在项目目录另开终端执行以下命令。

```sh
curl -H "Content-Type: application/json" -d null http://127.0.0.1:3210/api/modules/updates/check
curl -H "Content-Type: application/json" -d null http://127.0.0.1:3210/api/modules/updates/download
curl -H "Content-Type: application/json" -d null http://127.0.0.1:3210/api/modules/updates/status
```

第一条返回 `available` 和目标版本 `1.1.0`，第二条返回 `downloading`。约两秒后重复最后一条，应看到 `ready` 和本地清单路径。直接用 `node server.cjs` 启动时，`/api/modules/updates/status` 还会返回 `canUpdateInPlace: false`。只有在 `status` 为 `ready` 且 `canUpdateInPlace` 为 `true` 时，才提示部署者保存 `manifest` 路径并[安排停服](../../guide/server-package.md#online)。这个路径会暴露本机目录信息，请只向可信入口开放查询权限。
