# 保存与读取资料

做一个记事页。在浏览器中保存一段文字，刷新页面或换到桌面 App 后都能读回来。

沿用[上一节](./product-entry.md)的 `hello-noyau` 项目。你只需要添加 `notes.cjs`，再修改 `product.cjs` 和 `ui/index.html`。

## 声明模型和读写操作

在 `hello-noyau` 根目录安装模型契约包。以下命令和文件路径都相对于这个目录。

```sh
pnpm add --save-exact @rain-noyau/extension-contract@0.7.1
```

新建 `notes.cjs`。`defineModel()` 用默认字段声明要保存的数据，`models` 把这个模型注册给模块。操作通过第二个参数 `use` 取得集合，再读写其中的记录。

```js [notes.cjs]
const {
  defineModel, InvalidDraft, objectRef,
} = require('@rain-noyau/extension-contract')

const Note = defineModel('note', { body: '' })

module.exports = {
  id: 'notes',
  models: [Note],
  operations: {
    read(_, use) {
      return use(Note).get({}, { limit: 1 })[0]?.body ?? ''
    },
    save(input, use) {
      if (typeof input?.body !== 'string') {
        throw new InvalidDraft('正文必须是文字')
      }
      const notes = use(Note)
      const [current] = notes.get({}, { limit: 1 })
      if (current) notes.update(objectRef(current), { body: input.body })
      else notes.create({ body: input.body })
      return input.body
    },
  },
}
```

这个模块只维护一条记录。第一次保存时创建，之后根据原记录的引用更新。`limit: 1` 表示最多读取一条，`objectRef(current)` 用来定位这条记录。

每次 `operations` 调用中的模型修改一起提交。提交成功后，页面才会收到成功回执。操作抛错时，本次修改一起回滚。抛出 `InvalidDraft` 会让页面收到 HTTP 400 和你提供的错误信息。

## 注册模块

修改 `product.cjs`，在原来的 `app` 模块旁边加入 `notes`。

```js [product.cjs]
const { join } = require('node:path')
const app = require('./app.cjs')
const notes = require('./notes.cjs')

module.exports = {
  page: join(__dirname, 'ui'),
  modules: [app, notes],
}
```

`server.cjs` 和 `desktop.cjs` 都无需修改。它们会加载更新后的产品入口。

## 从页面保存和读取

将 `ui/index.html` 替换为以下内容。页面打开时先读取已保存的正文，点击「保存」后再提交输入。

```html [ui/index.html]
<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8">
    <title>我的记事页</title>
  </head>
  <body>
    <h1>我的记事页</h1>
    <label>正文 <textarea id="body" disabled></textarea></label>
    <button id="save" disabled>保存</button>
    <p id="status" role="status">正在读取…</p>
    <script type="module">
      const editor = document.querySelector('#body')
      const button = document.querySelector('#save')
      const status = document.querySelector('#status')

      async function call(operation, input = null) {
        const response = await fetch('/api/modules/notes/' + operation, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        })
        if (!response.ok) throw new Error(await response.text())
        return (await response.json()).data
      }

      editor.oninput = () => { status.textContent = '尚未保存' }

      try {
        editor.value = await call('read')
        editor.disabled = button.disabled = false
        status.textContent = '可以编辑'
      } catch {
        status.textContent = '读取失败，请重新打开页面'
      }

      button.onclick = async () => {
        editor.disabled = button.disabled = true
        status.textContent = '正在保存…'
        try {
          await call('save', { body: editor.value })
          status.textContent = '已保存'
        } catch {
          status.textContent = '请保留原文，另开一页核对保存结果'
        } finally {
          editor.disabled = button.disabled = false
        }
      }
    </script>
  </body>
</html>
```

## 读回已保存的文字

退出正在运行的 Server 或桌面 App，然后在项目根目录启动 Server。

```sh
node server.cjs
```

打开终端打印的地址，输入「写于浏览器」，点击「保存」。看到「已保存」后刷新页面，正文应仍为「写于浏览器」。

如果已经安装桌面 App，按 `Ctrl+C` 停止 Server，等终端回到命令提示符后运行以下命令。

```sh
pnpm exec electron desktop.cjs
```

桌面窗口应显示刚才的正文。两端读取的是 `data` 中的同一份资料。后续启动时继续传入这个目录，就能读到上次保存的内容。

::: tip 没看到「已保存」怎么办？
如果连接中断，可能只是回执丢失。先保留编辑框里的文字，再用另一个页面读回已保存的内容，核对后决定是否重新提交。参阅[保存结果待确认](../api/client.md#operation-error)。
:::

## 用业务唯一键防止重复登记 {#unique-keys}

如果要记录每部作品的各季进度，同一作品可以有多季，但同一季只能登记一次。你还可以为每季分配一个在这个模型中唯一的短名称。给 `defineModel()` 传入两组 `unique`，分别检查这两个条件。

本节需要两端宿主和模型契约包都支持 `unique`。在项目根目录新建 `catalog.cjs`，将 `product.cjs` 中的 `modules` 改为 `[app, notes, require('./catalog.cjs')]`。

```js [catalog.cjs]
const { defineModel } = require('@rain-noyau/extension-contract')

const Season = defineModel('season', { work: '', season: 0, slug: '', episode: 0 }, {
  unique: [['work', 'season'], ['slug']],
})

module.exports = {
  id: 'catalog',
  models: [Season],
  operations: {
    create(fields, use) { return use(Season).create(fields) },
    get(where, use) { return use(Season).get(where) },
  },
}
```

重启 Server，打开产品页面。在浏览器控制台运行下面的代码。

```js
async function catalog(operation, input) {
  const response = await fetch('/api/modules/catalog/' + operation, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (!response.ok) throw new Error(await response.text())
  return (await response.json()).data
}

const key = { work: 'A', season: 1 }
const results = await Promise.allSettled([
  catalog('create', { ...key, slug: 'a1' }),
  catalog('create', { ...key, slug: 'alias' }),
])
console.log(results)
console.log(await catalog('get', key))
```

首次运行时，两个请求只有一个成功。查询结果只有一条，`$ref` 与成功回执中的值相同。即使两次请求同时到达，模块也无需先查询再决定能否创建。

接着登记第二季并试用已占用的短名称。

```js
await catalog('create', { work: 'A', season: 2, slug: 'a2' })
await catalog('create', { work: 'B', season: 1, slug: 'a2' })
```

第一条请求成功，`episode` 采用默认值 `0`。第二条因 `slug` 重复而收到 HTTP 400。要换端核对，可以停止 Server，启动桌面 App，在开发者工具控制台定义同一个 `catalog()` 函数，再运行 `await catalog('get', { work: 'A', season: 2 })`。读回的第二季仍使用原来的 `$ref`。

创建记录时，所有键字段都要显式传入。修改时可以只传变化的字段，改到其他记录已占用的键会使本次操作失败。为已有资料新增约束时，先在[迁移步骤](./migration.md)中处理历史重复值。详见 [defineModel()](../api/models.md#define-model)。

## 按键保存进度，只为新发现的剧集登记提醒 {#save-progress}

继续使用上面的 `catalog.cjs`。同一季的进度可以多次更新，同一集的提醒只登记一次。把下面的代码追加到文件末尾。宿主和模型契约包都需要支持 `upsert()` 和 `insertIgnore()`。

```js [catalog.cjs]
const Episode = defineModel('episode', { work: '', season: 0, episode: 0, title: '' }, {
  unique: [['work', 'season', 'episode']],
})
const Reminder = defineModel('reminder', { event: '' })
module.exports.models.push(Episode, Reminder)

module.exports.operations.saveProgress = (fields, use) => {
  return use(Season).upsert(['work', 'season'], fields)
}

module.exports.operations.discover = (fields, use) => {
  const result = use(Episode).insertIgnore(['work', 'season', 'episode'], fields)
  if (result.status === 'created') {
    use(Reminder).create({ event: result.record.$ref })
  }
  return result
}

module.exports.operations.history = (_, use) => {
  return { events: use(Episode).get({}), reminders: use(Reminder).get({}) }
}
```

重启 Server，在产品页面的控制台重新定义上一节的 `catalog()` 函数。先保存作品 C 第一季的进度。

```js
const season = { work: 'C', season: 1 }
const fifth = await catalog('saveProgress', { ...season, slug: 'c1', episode: 5 })
const sixth = await catalog('saveProgress', { ...season, episode: 6 })
console.log(fifth.status, sixth.status)
console.log(await catalog('get', { $ref: fifth.record.$ref }))
```

首次运行会打印 `created updated`。用第一条回执的引用能读到一条进度，`episode` 是 `6`，`slug` 仍是 `'c1'`。新建需要提供所有业务唯一键字段。更新时只要提供用于匹配的整组键和要修改的字段。

接着模拟重复发现第 6 集。

```js
const episode = { work: 'C', season: 1, episode: 6 }
console.log(await catalog('discover', { ...episode, title: '初见' }))
console.log(await catalog('discover', { ...episode, title: '重试' }))
console.log(await catalog('history', null))
```

两次的 `status` 依次是 `created`、`skipped`，`record` 都是标题为「初见」的同一条记录。历史中只有一条事件和一条提醒，提醒的 `event` 等于事件的 `$ref`。停止 Server 后用桌面 App 打开同一资料目录，重新定义 `catalog()` 并再运行上面的发现代码，两次都会跳过。

这里的提醒是与事件一起保存的业务记录。需要实际投递时，可以在首次新建的分支里[登记可靠推送](../extensions/push/api.md#register-push)。方法的完整规则见 [upsert()](../api/models.md#upsert) 和 [insertIgnore()](../api/models.md#insert-ignore)。

## 一次保存多条进度 {#batch}

如果一次检查收到了同一季的多条进度，可以用 [`batch()`](../api/models.md#batch) 按顺序处理。在[前面的 `catalog.cjs`](#unique-keys) 末尾加上一个操作。

```js [catalog.cjs]
module.exports.operations.saveBatch = (items, use) => use(Season).batch(items)
```

重启 Server，在产品页面的控制台重新定义上面的 `catalog()` 函数。先登记作品 D 的第一季，把进度更新到第 6 集，再忽略一次重复登记。

```js
const seasonKey = ['work', 'season']
const d1 = { work: 'D', season: 1 }
const duplicate = { operation: 'insertIgnore', key: ['slug'], fields: { slug: 'd1', episode: 7 } }
const batch = [
  { operation: 'create', fields: { ...d1, slug: 'd1', episode: 5 } },
  { operation: 'upsert', key: seasonKey, fields: { ...d1, episode: 6 } },
  duplicate,
]
const results = await catalog('saveBatch', batch)
console.table(results.map(({ status, record }) => ({
  status, episode: record.episode, ref: record.$ref,
})))
console.log(await catalog('get', d1))
```

首次运行时，表格中的三行有相同的引用。依次可以看到 `created` 和 `5`、`updated` 和 `6`、`skipped` 和 `6`。查询只返回一条记录，进度是第 6 集。单独运行 `await catalog('saveBatch', [duplicate])` 只会得到 `skipped`，订阅者不会收到通知。

接着尝试登记第二季，在最后一项把它的短名称改成第一季已占用的 `d1`。

```js
const d2 = { work: 'D', season: 2 }
const changes = [
  { operation: 'create', fields: { ...d2, slug: 'd2' } },
  { operation: 'upsert', key: seasonKey, fields: { ...d1, episode: 9 } },
  { operation: 'upsert', key: seasonKey, fields: { ...d2, slug: 'd1' } },
]
await catalog('saveBatch', changes).catch(error => console.log(error.message))
console.log(await catalog('get', { work: 'D' }))
```

保存会因业务唯一键冲突收到 HTTP 400。查询仍只得到第一季的第 6 集。停止 Server，用桌面 App 接管这个资料目录后查询，结果相同。

[后台任务](../extensions/tasks/api.md)也能在 `run({ call })` 中用 `await call('catalog', 'saveBatch', changes)` 提交同一批数据。冲突时调用会抛出错误。页面和任务都应等整个操作成功后再显示「已保存」。

## 区分未知集数和零集 {#series}

如果新建一季时默认已有一集，集数尚未公布时又要显示「未知」，可以把集数声明成 `nullable(1)`。用 `json()` 保存每季的剧集标题，保留普通字符串数组来按标签筛选。

```js
const { defineModel, json, nullable } = require('@rain-noyau/extension-contract')

const Season = defineModel('season', {
  season: 0, episodes: nullable(1), details: json({ titles: [] }), tags: [],
}, { unique: [['season']] })
```

多季示例在 `src/examples/series/package.json` 中声明了模型、桌面和 Server 所需的包。先按[准备示例](../examples/notes.md#准备示例)安装依赖并构建仓库。在仓库根目录启动 Server，打开终端打印的本机地址，点击「登记三季」。

```sh
node src/examples/series/index.cjs
```

首次登记后，页面显示以下三行。重复点击不会覆盖已登记的资料。

| 季 | 创建时传入的字段 | 已发布 | 剧集标题 |
| --- | --- | --- | --- |
| 第 1 季 | 省略 `episodes` | 1 集 | 启程 |
| 第 2 季 | `episodes: null` | 未知 | — |
| 第 3 季 | `episodes: 0` | 0 集 | — |

按 `Ctrl+C` 停服，等终端返回后启动桌面 App。两端都使用仓库下的 `dist/series`。

```sh
pnpm --filter @noyau-example/desktop exec electron ../series/index.cjs
```

核对三行内容，点击「发布第二季首集」。页面应显示第二季已有「1 集」，标题为「归途」。退出桌面 App，重新启动 Server 并刷新页面，确认能看到同样的结果。

示例的 `publish` 操作同时更新集数和整份 `details`。原先的 `pending` 属性随旧值一起被替换。若只想更改一个属性，请在同一次操作中先读取原值，组装完整对象再保存。

::: details 查看示例的产品入口
<<< ../../src/examples/series/product.cjs{js}
:::

页面用 `episodes === null` 判断是否显示「未知」，这样不会把 `0` 当成空值。查询未知集数时也可以直接写 `use(Season).get({ episodes: null })`。使用[导出标记](../extensions/transfer/index.md)备份时，选中的字段会保留显式空值，未选中的非键字段在导入时使用模型默认值。详见 [json()](../api/models.md#json) 和 [nullable()](../api/models.md#nullable)。

## 接下来

- 要按时间和标题查找记录并显示总数，请看[筛选与分页](./filter-data.md)。
- 要用其他设备访问这份资料，可以[配置局域网访问](./lan-access.md)。
- 想体验列表、附件和 Vue 或 React 编辑器，可以[运行最小笔记](../examples/notes.md)。
