# 在两端离线查看原图

下载地址可能失效。如果用户希望离线查看图片，就把原图保存为附件，把返回的引用写进笔记。桌面 App 和独立 Server 接管同一份资料后，都能通过这个引用取得原件。

## 运行离线相册

按[准备示例](../notes.md#准备示例)构建仓库后，在仓库根目录启动桌面 App。

```sh
pnpm --filter @noyau-example/desktop exec electron ../photos/run.cjs
```

1. 选择一张不超过 5 MiB 的 PNG，输入「上午」，点击「保存笔记」。
2. 再次选择同一张图片，以「下午」为标题保存。页面出现两条笔记，原件只保存一份。
3. 关闭桌面 App，等进程退出。断开外网，在仓库根目录启动独立 Server。

```sh
node src/examples/photos/run.cjs
```

打开终端打印的本机地址，两条笔记都能显示原图。再保存一张 GIF，按 `Ctrl+C` 停服后重开桌面 App，三条笔记的图片都应可见。两端共用 `dist/photos`，无需保留上传时的文件路径。

## 接入已有产品

在产品项目根目录安装与宿主版本一致的扩展包。

```sh
pnpm add --save-exact @rain-noyau/attachments@0.7.1
```

在共享产品入口中注册附件扩展。以下示例为新模型声明 `photo` 字段。已有资料需要先[安排迁移](../../api/session.md#migration)，为历史记录填入有效引用，或使用可空字段并显式写入 `null`。

```js
const { defineModel } = require('@rain-noyau/extension-contract')
const { createAttachmentsModule, attachmentUrl } = require('@rain-noyau/attachments')

const Note = defineModel('note', { title: '', photo: '', source: '' })
const notes = {
  id: 'notes',
  models: [Note],
  operations: {
    save(input, use) {
      return use(Note).create(input)
    },
    list(_, use) {
      return use(Note).get({}).map(note => ({
        ...note, url: attachmentUrl(note.photo)
      }))
    }
  }
}

const attachments = createAttachmentsModule({ 'notes:note': ['photo'] })
module.exports = {
  page: require('node:path').join(__dirname, 'ui'),
  maxDraftBytes: 8 * 1024 * 1024,
  modules: [notes, attachments]
}
```

在页面中先保存原图，再保存笔记。以下函数接收用户选择的 `File` 和标题，返回可以放进页面的图片元素。

```js
import { callOperation } from '@rain-noyau/extension-contract/client'

async function savePhoto(file, title) {
  const content = new Uint8Array(await file.arrayBuffer()).toBase64()
  const { data: photo } = await callOperation('attachments', 'save', { content })
  const { data: note } = await callOperation('notes', 'save', { title, photo })
  const { data: notes } = await callOperation('notes', 'list')
  const image = new Image()
  image.alt = title
  image.src = notes.find(item => item.$ref === note.$ref).url
  return image
}
```

原图和笔记分别提交。如果第二步失败，可以用原引用重新保存笔记。重复上传相同内容也能取回相同的引用。`source` 可记录原始下载地址，显示图片时只访问 `url`。

要把选中的笔记带到新目录，请参阅[随笔记导出原图](./transfer.md#attachments)。

## 保留原件

原图保存在资料库中，会进入迁移保护点。缩略图可以从原图重新生成，可单独作为[可重建缓存](../../extensions/cache/index.md)管理。清理缩略图或删除笔记都不会清理原件。请为 Base64 编码后的请求、保存的原件和迁移保护点预留空间。

在仓库根目录用 `node --test tests/attachments.test.cjs` 复验。测试中，桌面保存的 PNG 在 Server 中按字节读回，Server 保存的 GIF 也在桌面成功显示。模拟第二步迁移报错或必需引用失效后，两端均从 v1 读回原笔记和原图。局域网访客验证前得到 403，验证后可以打开允许访问的原图。

[方法与模块操作](../../extensions/attachments/api.md) · [HTTP 端点](../../extensions/attachments/http.md)


## 限制附件读写权限

相册使用单张封面和多张照片时，可在产品入口声明两个引用字段。

```js
createAttachmentsModule({ 'albums:album': ['cover', 'photos'] })
```

若要限制为本机读写，给附件模块标记管理操作，在产品入口逐项授权。下面假设 `page`、`notes` 和模型中的 `photo` 字段已经声明。

```js
const attachments = createAttachmentsModule({ 'notes:note': ['photo'] })
const product = {
  page,
  modules: [notes, { ...attachments, management: ['read', 'save'] }],
  managementAccess: { attachments: { read: 'local', save: 'local' } }
}
```
