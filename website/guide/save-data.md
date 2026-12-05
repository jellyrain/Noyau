# 保存与读取资料

接着[接入产品](./product-entry.md)中的项目，做一个只保存一段文字的记事页。你将在浏览器中保存内容，刷新后读回；如果安装了桌面 App，还可以在桌面窗口中继续使用。

## 声明模型和读写操作

在 `hello-noyau` 根目录安装模型契约包。以下命令和文件路径都相对于这个目录。

```sh
pnpm add @rain-noyau/extension-contract@0.1.0
```

新建 `notes.cjs`。`defineModel()` 用默认字段声明要保存的数据，`models` 把这个模型注册给模块。操作通过第二个参数 `use` 取得集合，再读写其中的记录。

```js [notes.cjs]
const { defineModel, InvalidDraft, objectRef } = require('@rain-noyau/extension-contract')

const Note = defineModel('note', { body: '' })

module.exports = {
  id: 'notes',
  models: [Note],
  operations: {
    read(_, use) {
      return use(Note).get({})[0]?.body ?? ''
    },
    save(input, use) {
      if (typeof input?.body !== 'string') throw new InvalidDraft('正文必须是文字')
      const notes = use(Note)
      const [current] = notes.get({})
      if (current) notes.update(objectRef(current), { body: input.body })
      else notes.create({ body: input.body })
      return input.body
    },
  },
}
```

这个模块只维护一条记录。第一次保存时创建，之后根据原记录的引用更新。`get({})` 读取全部记录，`objectRef(current)` 取得更新时使用的 `{ $ref }` 条件。

每次 `operations` 调用中的模型修改一起提交。操作成功返回后，页面才会收到成功回执；操作抛错时，本次修改一起回滚。抛出 `InvalidDraft` 会让页面收到 HTTP 400 和你提供的错误信息。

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
          status.textContent = '未收到成功回执，请保留当前文字，重新打开页面核对保存结果'
        } finally {
          editor.disabled = button.disabled = false
        }
      }
    </script>
  </body>
</html>
```

## 读回已保存的文字

退出正在运行的 Server 或桌面 App，然后在项目根目录启动 Server：

```sh
node server.cjs
```

打开终端打印的地址，输入「写于浏览器」，点击「保存」。看到「已保存」后刷新页面，正文应仍为「写于浏览器」。

如果已经安装桌面 App，按 `Ctrl+C` 停止 Server，等终端回到命令提示符后运行：

```sh
pnpm exec electron desktop.cjs
```

桌面窗口应显示刚才的正文。两端读取的是 `data` 中的同一份资料。后续启动时继续传入这个目录，就能读到上次保存的内容。

## 接下来

需要保存多条记录、筛选或分页时，查阅[模型与集合 API](../api/models.md)。想看看包含列表、附件和 Vue / React 界面的完整应用，可以运行[最小笔记](../examples/notes.md)。需要为产品增加能力时，从[扩展包](../extensions/index.md)中选择要接入的包。
