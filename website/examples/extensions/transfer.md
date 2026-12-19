# 导出备份与导入资料 {#transfer}

用 `@rain-noyau/transfer` 把显示名称「我的应用」导出到文件，再用一个空资料目录读回来。示例生成明文包。导出敏感字段时，可以[要求口令加密](../../extensions/transfer/api.md#create-transfer-module)。迁移本机托管的凭据，请参阅[在另一台设备恢复授权](./credentials.md#transfer)。

## 安装 Transfer {#安装}

在产品根目录安装 Transfer 和用于声明模型的 `extension-contract`。各包应与宿主使用同一版本。

```sh
pnpm add --save-exact @rain-noyau/transfer@0.7.1 @rain-noyau/extension-contract@0.7.1
```

## 接入产品入口

接着[记事页](../notepad.md)中的项目，将 `product.cjs` 改成下面这样。`settings` 模块可以保存一个显示名称，Transfer 通过「设置」标记导出该字段。包文件放在与 `data` 并列的位置。

本例会替换产品入口，建议使用记事页项目的副本。在已有产品中接入时，保留自己的模块，再加入 Transfer。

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

module.exports = { page: join(__dirname, 'ui'), modules: [require('./notes.cjs'), settings, transfer] }
```

这里保留了记事页的 `notes` 模块，只有显示名称会进入导出包。`settings:profile` 由模块标识 `settings` 和模型名称 `profile` 组成。`name: ['设置']` 为字段指定导出标记，导出时选中「设置」就会包含这个字段。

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

控制台应打印 `1`，表示导出了一条记录。`settings.export.jsonl` 保存在运行 Server 的机器上，位置由 `file` 指定。使用构建工具时，也可以[通过客户端导出](../../extensions/transfer/api.md#export)。

## 在空资料目录读回

按 `Ctrl+C` 停止原来的 Server。把[记事页](../notepad.md)的 `server.cjs` 复制为 `import-server.cjs`，将副本中的 `join(__dirname, 'data')` 改成 `join(__dirname, 'imported-data')`。请使用尚未存放资料的新目录。`product.cjs` 中的 `file` 仍指向刚才导出的包。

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

继续使用上面的显示名称示例。在新建的样本目录中，把 `Profile`、`addExample` 中创建记录的语句和 Transfer 的 `fields` 改为以下内容。已有资料需要先[处理历史重复记录](../migration.md#unique-keys)。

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

如果笔记需要离线查看，请先[注册附件模块并声明引用字段](../../extensions/attachments/index.md)。再给笔记的字段指定导出标记。下面的例子将标题以「草稿」开头的笔记单独归类，默认只导出公开笔记。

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

[构建仓库示例](../notes.md#准备示例)后，在仓库根目录运行下面的命令。示例使用 `dist/photos` 存放源资料，使用 `dist/photos-restored` 读回备份。请用空的示例目录复现下列数量。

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
  modules: [require('./notes.cjs'), settings, transfer],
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

`incoming.models` 应显示一条 `settings:profile`，`removed` 列出当前资料。取消返回 `null`，原资料保持不变。重新预览并确认后返回 `1`。在「检查更新」示例中还能[查看不会重复执行的任务和提醒](../update-reminders.md#restore)。

确认后，运行端暂停受理新工作，等已接收的写入和发送结束，再重新核对资料目录和导出包。后台刚写回的回执也会使预览失效。遇到 HTTP 409，请重新展示替换范围并取得确认。失败后原调度继续，别自动重试替换。

::: warning 整份替换的范围
即使包中只包含「设置」，整份替换也会移除目标资料目录内原有的其他记录、附件和未完成任务。需要保留目标内容时，请改用空资料目录。
:::

未启用预览和凭据迁移的产品仍可使用原有的[导入方式](../../extensions/transfer/api.md#import)。普通导出、导入空目录沿用原访问范围。要让桌面 App 和本机入口在用户确认后整份替换，请在产品入口声明 `managementAccess: { transfer: { import: 'local' } }`。此时访客直接提交 `{ replace: true }` 会收到 HTTP 403，原资料保持不变。

[查看预览和口令参数](../../extensions/transfer/api.md#preview) · [在最小笔记中导出并读回附件](../features.md#transfer)


## 确认恢复旧版已读进度 {#conversion}

旧版从 0 开始记录章节序号，新版从 1 开始显示已读章数。试着只导出「已读」，然后在已有收藏的新版产品中预览这个包。你可以取消、确认整份替换，或模拟预览后又保存了一条收藏。

在装好 Transfer 的[记事页项目](../notepad.md)中，新建以下文件，保留原有 `ui` 目录。脚本启动两个只供本机访问的独立 Server，用临时目录隔开两份示例资料，结束时清理临时目录。

```js [preview.cjs]
const { mkdtemp, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { createInterface } = require('node:readline/promises')
const { serve } = require('@rain-noyau/server')
const { defineModel, InvalidDraft } = require('@rain-noyau/extension-contract')
const { createTransferModule } = require('@rain-noyau/transfer')

const conversion = {
  steps: {
    1: {
      required: { 'library:reading': ['title', 'chapter'] },
      convert(records) {
        return records.map(row => {
          if (row.model !== 'library:reading') return row
          const { title, chapter } = row.fields
          if (!Number.isSafeInteger(chapter) || chapter < 0) {
            throw new InvalidDraft('章节序号应为非负整数')
          }
          return { ...row, fields: { title, progress: chapter + 1 } }
        })
      },
    },
  },
  previewFields: {
    'library:reading': ['title', 'progress'],
    'library:favorite': ['title'],
  },
}

function product(file, dataVersion) {
  const old = dataVersion === 1
  const Reading = defineModel('reading', old ? { title: '', chapter: 0 } : { title: '', progress: 0 })
  const Favorite = defineModel('favorite', { title: '' })
  const library = {
    id: 'library',
    models: [Reading, Favorite],
    operations: {
      read(input, use) { return use(Reading).create(input) },
      star(input, use) { return use(Favorite).create(input) },
      favorites(_, use) { return use(Favorite).get({}).map(row => row.title) },
      progress(_, use) { return use(Reading).get({}).map(row => row.progress) },
    },
  }
  const transfer = createTransferModule({
    product: 'books', file, dataVersion, defaultTags: ['已读'],
    confirmImport: true, conversion: old ? undefined : conversion,
    fields: {
      'library:reading': { title: ['已读', '目录'], [old ? 'chapter' : 'progress']: ['已读'] },
      'library:favorite': { title: ['收藏'] },
    },
  })
  return {
    page: join(__dirname, 'ui'), modules: [library, transfer],
    managementAccess: { transfer: { preview: 'local', cancelImport: 'local', import: 'local' } },
  }
}

async function call(server, path, input = null) {
  const response = await fetch(server.url + '/api/modules/' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  })
  if (!response.ok) throw Object.assign(new Error(await response.text()), { status: response.status })
  return (await response.json()).data
}

async function restore(target, terminal) {
  let simulateChange = process.argv.includes('--change')
  while (true) {
    const { token, conversion } = await call(target, 'transfer/preview')
    console.log('将恢复', conversion.incoming.map(row => row.fields))
    console.log('将移除', conversion.removed.map(row => row.fields.title))
    const choice = await terminal.question('整份替换？输入 yes 确认，其他输入取消：')
    if (choice !== 'yes') {
      await call(target, 'transfer/cancelImport', { token })
      return
    }
    if (simulateChange) {
      await call(target, 'library/star', { title: '太阳' })
      simulateChange = false
    }
    try {
      await call(target, 'transfer/import', { token })
      return
    } catch (error) {
      if (error.status !== 409) throw error
      console.log(error.message)
    }
  }
}

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'books-'))
  const file = join(root, 'books.jsonl')
  const terminal = createInterface({ input: process.stdin, output: process.stdout })
  let source, target
  try {
    source = await serve(product(file, 1), join(root, 'old'), 0)
    target = await serve(product(file, 2), join(root, 'new'), 0)
    await call(source, 'library/read', { title: '星空', chapter: 6 })
    await call(source, 'transfer/export', ['已读'])
    await call(target, 'library/star', { title: '月亮' })
    await restore(target, terminal)
    console.log('已读章数', await call(target, 'library/progress'))
    console.log('现有收藏', await call(target, 'library/favorites'))
  } finally {
    terminal.close()
    await source?.close()
    await target?.close()
    await rm(root, { recursive: true, force: true })
  }
}

main().catch(console.error)
```

运行 `node preview.cjs`。核对进度和收藏后输入 `yes`，预期输出如下。

```text
将恢复 [ { title: '星空', progress: 7 } ]
将移除 [ '月亮' ]
整份替换？输入 yes 确认，其他输入取消：yes
已读章数 [ 7 ]
现有收藏 []
```

重新运行，直接按回车取消。已读章数仍是 `[]`，收藏仍有「月亮」。

再运行 `node preview.cjs --change`。第一次输入 `yes` 后，示例在提交确认前新增「太阳」。运行端返回 409，提示「目标资料已变化，请重新预览并确认」。示例重新预览，这次将移除两条收藏。按回车可以保留两条收藏，只有再次输入 `yes` 才会整份替换。实际页面应同时展示[预览结果](../../extensions/transfer/api.md#preview)中的附件、其他文件、凭据引用、跳过的工作和重新安排的计划。

把导出时的 `['已读']` 改为 `['目录']` 再运行。旧包里只有书名，预览会提示「资料版本 v1 缺少必需字段：library:reading.chapter」。产品只能用包中实际导出的字段转换。若需要直接升级整份原资料目录，请参阅[资料迁移](../../guide/migration.md)。

## 按条件导出和确认替换

下面的 TypeScript 片段可以分别接入产品入口和前端项目。字段标记由运行端决定，选择哪些标记和凭据则由用户决定。

### 配置导出字段

下面的模块把笔记和渠道地址列入默认导出。同时勾选「设置」和「凭据」时，每条渠道记录的 `key` 只收一次。产品可以根据业务条件跳过某些记录，例如仅给已归档笔记的正文字段打标。

```ts
import { join } from 'node:path'
import { createTransferModule } from '@rain-noyau/transfer'

const transfer = createTransferModule({
  product: 'my-notes',
  file: join(process.cwd(), 'my-notes.export.jsonl'),
  defaultTags: ['笔记', '设置'],
  requireEncryption: tags => tags.includes('设置') || tags.includes('凭据'),
  fields: {
    'notes:note': {
      title: ['笔记'],
      body: record => record.fields.archived ? ['笔记'] : [],
    },
    'reminders:channel': {
      address: ['设置'],
      key: ['设置', '凭据'],
    },
  },
})
```

### 从页面导出

```ts
import { callOperation } from '@rain-noyau/extension-contract/client'

async function exportSettings(passphrase: string) {
  const { data: count } = await callOperation<number>('transfer', 'export', {
    tags: ['设置', '凭据'],
    passphrase,
  })
  return count
}
```

需要导出凭据时，先启用凭据迁移，选择用户允许迁移的引用。

```ts
import { callOperation } from '@rain-noyau/extension-contract/client'

async function exportSelected(credentials: string[], passphrase: string) {
  const { data } = await callOperation<number>('transfer', 'exportCredentials', {
    tags: ['设置'], credentials, passphrase,
  })
  return data
}
```

### 预览和确认

开启 `confirmImport` 后，页面使用下面的类型读取替换范围。用户取消时释放预览，确认时传回一次性标识。

```ts
type Contents = {
  records: number
  models: Record<string, number>
  attachments: number
}
type Preview = {
  conversion?: {
    from: number
    to: number
    incoming: import('@rain-noyau/extension-contract').SnapshotRecord[]
    removed: import('@rain-noyau/extension-contract').SnapshotRecord[]
  }
  token: string
  encrypted: boolean
  credentials: { included: string[], referencesOnly: string[] }
  incoming: Contents
  removed: Contents & { files: string[] }
  skipped: { tasks: string[], messages: string[] }
  rescheduledPlans: string[]
}
```

```ts
import { callOperation } from '@rain-noyau/extension-contract/client'

async function restore(passphrase?: string) {
  const { data } = await callOperation<Preview | null>('transfer', 'preview', { passphrase })
  if (!data) return
  const { token, ...impact } = data
  if (!window.confirm('整份替换将移除原目录内全部内容。\n' + JSON.stringify(impact, null, 2))) {
    await callOperation('transfer', 'cancelImport', { token })
    return
  }
  return (await callOperation<number>('transfer', 'import', { token, passphrase })).data
}
```

### 未启用预览时处理冲突

```ts
import { callOperation, OperationError } from '@rain-noyau/extension-contract/client'

async function importFile(passphrase?: string) {
  const options: { passphrase?: string } = {}
  if (passphrase) options.passphrase = passphrase
  try {
    return (await callOperation<number>('transfer', 'import', options)).data
  } catch (error) {
    if (!(error instanceof OperationError) || error.status !== 409) throw error
    if (!window.confirm('整份替换资料目录？旧设置、附件和未完成任务都将移除。')) return
    return (await callOperation<number>('transfer', 'import', { ...options, replace: true })).data
  }
}
```
