# 升级与回档

升级时，新版要从原资料目录读回预期内容。产品确认就绪且 Noyau 记录成功后，才会开放写入和后台任务。确认前，业务写入会收到 `503`，请在升级成功后重新提交。

| 你的交付方式 | 从哪里开始 |
| --- | --- |
| 用 `packDesktop()` 打包 | [从 App 安装更新](./desktop-package.md#upgrade) |
| 用 `packServer()` 打包 | [在原终端停服并更新](./server-package.md#upgrade) |
| 自己管理程序目录和启动命令 | 继续本页的固定入口示例 |

本页演示如何用固定入口验证一次回档和一次升级。旧版先保存「交接测试」，新版再从原目录读回这条笔记。在已接入 `@rain-noyau/core`、`@rain-noyau/extension-contract` 和 `@rain-noyau/server` 的项目中新建一个空目录，在里面保存以下两个文件。

## 声明首次启动时要读取的内容

将下面的代码保存为 `program.cjs`。程序读取第一条笔记。这个例子中，新旧版的资料格式相同，正文应完全一致。如果升级需要[迁移历史资料](./migration.md)，请在 `confirm` 中按新版格式核对预期值。

```js [program.cjs]
const fs = require('node:fs')
const { join } = require('node:path')
const { defineModel } = require('@rain-noyau/extension-contract')
const { serve } = require('@rain-noyau/server')

const Note = defineModel('note', { body: '' })
const version = fs.readFileSync(join(__dirname, 'version'), 'utf8')
const product = {
  page: join(__dirname, 'page'),
  modules: [{
    id: 'notes', models: [Note], observable: ['read'],
    operations: {
      read(_, use) { return use(Note).get({}, { limit: 1 })[0]?.body ?? null },
      save(body, use) { use(Note).create({ body }) },
    },
  }],
  upgrade: {
    version, timeoutMs: 5000,
    read: { module: 'notes', operation: 'read' },
    confirm(actual, previous) {
      return process.argv[3] !== 'reject' && actual === previous
    },
  },
}
module.exports = product

async function main() {
  const [, , directory, mode, upgradeId] = process.argv
  const server = await serve(product, directory, 0, { upgradeId })
  async function call(name, input = null) {
    const res = await fetch(server.url + '/api/modules/notes/' + name, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    })
    if (!res.ok) throw new Error(await res.text())
    return (await res.json()).data
  }
  try {
    if (mode === 'save') await call('save', '交接测试')
    console.log(version, await call('read'))
  } finally { await server.close() }
}
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1 })
```

## 保留同一个启动入口

将下列脚本保存为 `start.cjs`。第一次运行会把旧程序放入 `app/current`。示例用本地文件模拟下载。实际交付时，请在解包前核对更新包的来源和内容。

```js [start.cjs]
const fs = require('node:fs')
const { join } = require('node:path')
const { launchProduct } = require('@rain-noyau/core')

const mode = process.argv[2] ?? 'open'
const installation = join(__dirname, 'app')
function install(dir, version) {
  fs.mkdirSync(join(dir, 'page'), { recursive: true })
  fs.writeFileSync(join(dir, 'page', 'index.html'), '笔记')
  fs.writeFileSync(join(dir, 'version'), version)
  fs.copyFileSync(join(__dirname, 'program.cjs'), join(dir, 'program.cjs'))
}
if (!fs.existsSync(installation)) install(join(installation, 'current'), '1.0')

launchProduct({
  installation,
  directory: join(__dirname, 'data'),
  command(program, directory, id) {
    const args = [process.execPath, join(program, 'program.cjs'), directory, mode]
    if (id) args.push(id)
    return args
  },
  update: ['reject', 'update'].includes(mode) ? {
    load: program => require(join(program, 'program.cjs')),
    download(cache) { install(join(cache, 'release'), '2.0') },
    unpack(cache, candidate) {
      fs.cpSync(join(cache, 'release'), candidate, { recursive: true })
    },
  } : undefined,
}).then(code => { process.exitCode = code })
```

## 验证回档和升级

依次运行以下命令。每次都会从本机接口读回笔记、打印结果并停服。

| 命令 | 预期结果 |
| --- | --- |
| `node start.cjs save` | 旧版保存笔记，打印 `1.0 交接测试`。 |
| `node start.cjs reject` | 新版主动报告失败。旧版自动启动，日志包含首次启动失败、程序 1.0、实际目录及资料版本 v1，随后打印 `1.0 交接测试`。 |
| `node start.cjs` | 仍打印 `1.0 交接测试`，不会自行重试。 |
| `node start.cjs update` | 用户明确重试。新版正常读回并确认，打印 `2.0 交接测试`。 |
| `node start.cjs` | 仍打印 `2.0 交接测试`。 |

## 接入桌面 App

桌面 App 沿用同一份产品声明。使用 [packDesktop() 生成支持升级的桌面包](./desktop-package.md#upgrade)时，框架会在主窗口调用相同的读取操作，回档后首次打开时显示恢复结果。自行提供固定入口时，让 `command` 直接启动 Electron，在主进程调用 `runDesktop(product, directory, { upgradeId })`。

## 中途退出后如何恢复？

升级前请将用户另存的安装包放在 `current` 和 `.noyau-upgrade` 之外。自行提供固定入口并在每次启动时调用 `launchProduct()` 时，成功记录写入前强退，重开会恢复旧程序与原资料。写入后即使清理中断，重开也会保留新版和最新保存，并继续清理回退副本、临时目录和框架缓存。`packDesktop()` 生成的图形入口只在用户发起更新时运行升级程序，支持新版首次启动失败时自动回退。

[查看 launchProduct() 参数与返回值](../api/launcher.md#launch-product)
