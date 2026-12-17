# 按类别管理可重建缓存

用户清理缩略图后，还能从保留的[离线原图](../../extensions/attachments/index.md)重新生成。把缩略图交给 Cache，把原图留在 Attachments。即使原图仍有下载地址，也请保留这份原件。

## 在离线相册中试用

相册示例的本机操作 `notes.preview({ photo, category, content? })` 用原图引用查询缩略图或预览图，未命中返回 `null`。页面读取原图并缩放后，再传入 PNG 的 Base64 字符串 `content`，得到缓存的 Base64 内容。

按[准备示例](../notes.md#准备示例)构建仓库后，在仓库根目录启动独立 Server。

```sh
node src/examples/photos/run.cjs --transfer
```

1. 打开终端打印的本机地址。在空相册中，用同一张宽 240、高 120 像素的 PNG 保存「上午」和「下午」两条笔记。
2. 依次点击「显示预览图」和「显示缩略图」。两种尺寸各缓存一份，下方两条笔记都显示宽 96 像素的缩略图。页面列出每类的文件数和字节数。
3. 点击「清理缩略图」。缩略图占用降到 0，预览图仍有一份，已经显示的图片继续可见。点击「显示原图」可以读回原始尺寸。
4. 将缓存容量设为 `0`，点击「应用容量」。预览图也会被清理。再将容量设为 `1048576` 字节并应用，按 `Ctrl+C` 停服。

断开外网，在仓库根目录启动桌面 App。

```sh
pnpm --filter @noyau-example/desktop exec electron ../photos/run.cjs --transfer
```

页面仍显示两条笔记和 1048576 字节的容量上限。点击「显示缩略图」，相册用浏览器的 Canvas 从保留的原图重新生成一份缩略图。想把笔记带到新目录，可以[随笔记导出原图](./transfer.md#attachments)。新目录采用默认容量，第一次查看缩略图时重建缓存。

## 为自己的产品接入

在产品目录安装与运行端同版本的扩展包。

```sh
pnpm add --save-exact @rain-noyau/cache@0.7.1
```

假设用户要下载一份压缩的笔记正文。产品保留原文，只缓存能从原文再次生成的 gzip 文件。下面的产品入口用正文的摘要作为标识，正文变化后会使用新的缓存。

```js
const { createHash } = require('node:crypto')
const { join } = require('node:path')
const { gzipSync } = require('node:zlib')
const { defineModel, objectRef, InvalidDraft } = require('@rain-noyau/extension-contract')
const { createCacheModule } = require('@rain-noyau/cache')

const cache = createCacheModule(['gzip'])
const Note = defineModel('note', { body: '' })
const notes = {
  id: 'notes',
  models: [Note],
  operations: {
    save(input, use) { return use(Note).create(input) }
  },
  actions: {
    async download(input, context) {
      const note = await context.transaction(use => {
        const [saved] = use(Note).get(objectRef(input))
        if (!saved) throw new InvalidDraft('找不到笔记')
        return saved
      })
      const key = createHash('sha256').update(note.body).digest('hex')
      return cache.withFile(context, 'gzip', key,
        () => gzipSync(note.body),
        bytes => Buffer.from(bytes).toString('base64')
      )
    }
  }
}

module.exports = {
  page: join(__dirname, 'ui'),
  modules: [notes, cache],
  managementAccess: {
    cache: { stats: 'local', setCapacity: 'local', clear: 'local' }
  }
}
```

在产品的页面代码中保存并下载笔记。两个并发请求会共享生成结果。

```js
import { callOperation } from '@rain-noyau/extension-contract/client'

const { data: note } = await callOperation('notes', 'save', { body: '秋天' })
const download = () => callOperation('notes', 'download', note)
const [a, b] = await Promise.all([download(), download()])
console.log(a.data === b.data) // true

const { data } = await callOperation('cache', 'stats')
console.log(data.categories[0].files) // 新目录中为 1
await callOperation('cache', 'clear', { category: 'gzip' })
console.log((await download()).data === a.data) // true
```

## 验证清理范围

在仓库根目录运行 `node --test tests/cache.test.cjs tests/photo-cache.test.cjs`。测试中，两位读取方共用 5 字节的文件，容量降到 0 后，最后一位读取方释放前仍能查到 5 字节，释放后为 0。模拟下载失败时仍能读回离线原件。独立 Server 清理后导出两条笔记和一份原图，桌面 App 接管原目录或导入新目录后都显示两张宽 96 像素的缩略图，统计均为一份。

原有的[按模型清理](../../api/module-runtime.md#create-cache-cleanup)仍可单独使用。

[方法与模块操作](../../extensions/cache/api.md) · [HTTP 端点](../../extensions/cache/http.md)
