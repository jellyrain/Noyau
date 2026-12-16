# 保存与读取资料

做一个记事页。在浏览器中保存一段文字，刷新页面或换到桌面 App 后都能读回来。

沿用[上一节](./product-entry.md)的 `hello-noyau` 项目。你只需要添加 `notes.cjs`，再修改 `product.cjs` 和 `ui/index.html`。

## 声明模型和读写操作

在 `hello-noyau` 根目录安装模型契约包。以下命令和文件路径都相对于这个目录。

```sh
pnpm add --save-exact @rain-noyau/extension-contract@0.6.0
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

## 接下来

- 要按时间和标题查找记录并显示总数，请看[筛选与分页](./filter-data.md)。
- 要用其他设备访问这份资料，可以[配置局域网访问](./lan-access.md)。
- 想体验列表、附件和 Vue 或 React 编辑器，可以[运行最小笔记](../examples/notes.md)。
