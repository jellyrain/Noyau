# 导出与导入资料 {#transfer}

用 `@rain-noyau/transfer` 把显示名称「我的应用」导出到文件，再用一个空资料目录读回来。示例生成明文包。导出敏感字段时，可以[要求口令加密](./api.md#create-transfer-module)。迁移本机托管的凭据，请参阅[在另一台设备恢复授权](../credentials/index.md#transfer)。

## 安装

在产品根目录安装 Transfer 和用于声明模型的 `extension-contract`。各包应与宿主使用同一版本。

```sh
pnpm add --save-exact @rain-noyau/transfer@0.6.0 @rain-noyau/extension-contract@0.6.0
```

## 接入产品入口

接着[快速上手](../../guide/quick-start.md)中的项目，将 `product.cjs` 改成下面这样。`settings` 模块可以保存一个显示名称，Transfer 通过「设置」标记导出该字段。包文件放在与 `data` 并列的位置。

本例会替换产品入口，建议使用快速上手项目的副本。在已有产品中接入时，保留自己的模块，再加入 Transfer。

```js [product.cjs]
const { join } = require('node:path')
const { defineModel } = require('@rain-noyau/extension-contract')
const { createTransferModule } = require('@rain-noyau/transfer')

const Profile = defineModel('profile', { name: '' })
const settings = {
  id: 'settings',
  models: [Profile],
  operations: {
    addExample(_, use) {
      const profiles = use(Profile)
      return profiles.get({})[0]?.$ref ?? profiles.create({ name: '我的应用' }).$ref
    },
    read(_, use) { return use(Profile).get({})[0]?.name ?? '' },
  },
}

const transfer = createTransferModule({
  product: 'hello-noyau',
  file: join(__dirname, 'settings.export.jsonl'),
  defaultTags: ['设置'],
  fields: { 'settings:profile': { name: ['设置'] } },
})

module.exports = { page: join(__dirname, 'ui'), modules: [settings, transfer] }
```

`settings:profile` 由模块标识 `settings` 和模型名称 `profile` 组成。`name: ['设置']` 为字段指定导出标记，导出时选中「设置」就会包含这个字段。

## 导出到文件 {#导出一次}

运行 `node server.cjs`，打开终端打印的本机地址。在产品页面的浏览器控制台运行以下代码。

```js
async function post(path) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: 'null',
  })
  if (!response.ok) throw new Error(await response.text())
  return (await response.json()).data
}

await post('/api/modules/settings/addExample')
console.log(await post('/api/modules/transfer/export'))
```

控制台应打印 `1`，表示导出了一条记录。`settings.export.jsonl` 保存在运行 Server 的机器上，位置由 `file` 指定。使用构建工具时，也可以[通过客户端导出](./api.md#export)。

## 在空资料目录读回

按 `Ctrl+C` 停止原来的 Server。把[快速上手](../../guide/quick-start.md)的 `server.cjs` 复制为 `import-server.cjs`，将副本中的 `join(__dirname, 'data')` 改成 `join(__dirname, 'imported-data')`。请使用尚未存放资料的新目录。`product.cjs` 中的 `file` 仍指向刚才导出的包。

```sh
node import-server.cjs
```

打开终端打印的地址，在页面控制台只复制上面的 `post()` 函数定义，再执行下面两行。

```js
console.log(await post('/api/modules/transfer/import')) // 1
console.log(await post('/api/modules/settings/read'))   // 我的应用
```

第一次导入前，`imported-data` 中没有业务记录。导入完成后，显示名称与导出时一致，原来的 `data` 目录仍保留源资料。

## 选齐业务唯一键字段 {#unique-keys}

继续使用上面的显示名称示例。在新建的样本目录中，把 `Profile`、`addExample` 中创建记录的语句和 Transfer 的 `fields` 改为以下内容。已有资料需要先[处理历史重复记录](../../guide/migration.md#unique-keys)。

```js
const Profile = defineModel('profile', { code: '', name: '' }, { unique: [['code']] })
```

```js
return profiles.get({})[0]?.$ref ?? profiles.create({ code: 'app', name: '我的应用' }).$ref
```

```js
fields: { 'settings:profile': { name: ['设置'], code: ['编号'] } },
```

启动 Server，在产品页面的控制台定义上面的 `post()`，再执行以下代码。

```js
await post('/api/modules/settings/addExample')
for (const tags of [['设置'], ['设置', '编号']]) {
  const response = await fetch('/api/modules/transfer/export', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tags }),
  })
  console.log(response.status, response.ok ? (await response.json()).data : await response.text())
}
```

第一次只选中显示名称，控制台打印 `400 缺少业务唯一键字段：settings:profile.code`。原包保持不变。第二次选齐了标记，控制台打印 `200 1`。在空目录导入后再调用 `settings.addExample`，会返回原来的 `$ref`。模型有多组键时，每一组都要选齐。

## 随笔记导出原图 {#attachments}

如果笔记需要离线查看，请先[注册附件模块并声明引用字段](../attachments/index.md)。再给笔记的字段指定导出标记。下面的例子将标题以「草稿」开头的笔记单独归类，默认只导出公开笔记。

```js
const { join } = require('node:path')
const { createTransferModule } = require('@rain-noyau/transfer')

const tags = row => row.fields.title.startsWith('草稿') ? ['草稿'] : ['公开']
const transfer = createTransferModule({
  product: 'photos',
  file: join(__dirname, 'photos.export'),
  defaultTags: ['公开'],
  fields: {
    'notes:note': { title: tags, photo: tags, source: tags }
  }
})
```

将 `transfer` 与 `notes`、`attachments` 一起注册。给必需的 `photo` 和标题使用相同的标记，确保每条导出的笔记都有原图。Transfer 根据命中标记的字段读取附件，多个引用共用一份原件。即使保留了下载地址 `source`，恢复时也无需联网。

### 在两端试一试

[构建仓库示例](../../examples/notes.md#准备示例)后，在仓库根目录运行下面的命令。示例使用 `dist/photos` 存放源资料，使用 `dist/photos-restored` 读回备份。请用空的示例目录复现下列数量。

```sh
pnpm --filter @noyau-example/desktop exec electron ../photos/run.cjs --transfer
```

用同一张 PNG 分别保存「上午」和「下午」，再用另一张图片保存「草稿一」。在桌面窗口的开发者工具控制台执行下面的代码。

```js
await call('transfer/export', { tags: ['公开'], passphrase: '离线相册' }) // 3
```

`call` 是示例页面提供的请求函数。返回的 `3` 包括两条笔记和一份原图。包写入 `dist/photos.export`，其中没有草稿和它的图片。退出桌面 App，断开外网后启动独立 Server。

```sh
node src/examples/photos/run.cjs --restored
```

打开终端打印的本机地址，在页面控制台执行以下代码。

```js
await call('transfer/import', { passphrase: '离线相册' }) // 3
const notes = await call('notes/list')
notes.map(note => note.title) // ['上午', '下午']
notes[0].photo === notes[1].photo // true
```

刷新页面，两条笔记都应显示原图。若要使用普通包，在导出和导入时都省略 `passphrase`。要反向演练，用 `node src/examples/photos/run.cjs --transfer` 导出，再用 `pnpm --filter @noyau-example/desktop exec electron ../photos/run.cjs --restored` 在空目录导入。已有资料时请先了解[整份替换的范围](#导入已有资料的目录)。

在仓库根目录运行 `node --test tests/attachment-transfer.test.cjs` 可复验。桌面导出的 PNG 与 Server 导出的 GIF 分别经普通包和加密包在另一端按字节读回。整份替换时，Server 在整理记录阶段强退，桌面接管后仍读到旧笔记和 PNG。在移除旧资料时强退，接管后读到两条新笔记和 GIF。

## 导入已有资料的目录

已有资料时，先让用户看清哪些内容会被移除。在上面的显示名称示例中，给 `createTransferModule()` 的选项加上 `confirmImport: true`，并将产品入口的导出改为以下内容。

```js [product.cjs]
module.exports = {
  page: join(__dirname, 'ui'),
  modules: [settings, transfer],
  managementAccess: {
    transfer: { preview: 'local', cancelImport: 'local', import: 'local' },
  },
}
```

在测试目录重新启动 `node import-server.cjs`，保留上面导出的 `settings.export.jsonl`。在本机页面的控制台执行以下代码。桌面 App 会弹出文件选择器，独立 Server 直接使用产品入口指定的文件。

```js
async function restore(operation, input = null) {
  const response = await fetch('/api/modules/transfer/' + operation, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (!response.ok) throw new Error(await response.text())
  return (await response.json()).data
}

const preview = await restore('preview')
if (preview) {
  const { token, ...impact } = preview
  const confirmed = window.confirm('整份替换将移除当前全部资料。\n' + JSON.stringify(impact, null, 2))
  console.log(await restore(confirmed ? 'import' : 'cancelImport', { token }))
}
```

`incoming.models` 应显示一条 `settings:profile`，`removed` 列出当前资料。取消返回 `null`，原资料保持不变。重新预览并确认后返回 `1`。在「检查更新」示例中还能[查看不会重复执行的任务和提醒](../../examples/update-reminders.md#restore)。

确认后，运行端暂停受理新工作，等已接收的写入和发送结束，再重新核对资料目录和导出包。后台刚写回的回执也会使预览失效。遇到 HTTP 409，请重新展示替换范围并取得确认。失败后原调度继续，别自动重试替换。

::: warning 整份替换的范围
即使包中只包含「设置」，整份替换也会移除目标资料目录内原有的其他记录、附件和未完成任务。需要保留目标内容时，请改用空资料目录。
:::

未启用预览和凭据迁移的产品仍可使用原有的[导入方式](./api.md#import)。普通导出、导入空目录沿用原访问范围。要让桌面 App 和本机入口在用户确认后整份替换，请在产品入口声明 `managementAccess: { transfer: { import: 'local' } }`。此时访客直接提交 `{ replace: true }` 会收到 HTTP 403，原资料保持不变。

[查看预览和口令参数](./api.md#preview) · [在最小笔记中导出并读回附件](../../examples/features.md#transfer)
