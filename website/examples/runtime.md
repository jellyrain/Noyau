# 模块后台、缓存与恢复

下列片段分别演示[模块运行接口](../api/module-runtime.md)的三种用法。它们可以独立接入自己的模块。

## 在后台监听进度 {#watch}

在后台将最新进度同步到本机状态栏时，可以在 `background` 函数内遍历变更。假设 `Progress` 是本模块注册的进度模型，下面的示例先将结果打印到控制台。

```js
async function background(runtime) {
  for await (const _ of runtime.changes()) {
    const progress = await runtime.transaction(use => use(Progress).get({}))
    console.log(progress)
  }
}
```

启动后先看到当前进度，再次保存后可看到新进度。循环内部提交的写入也会触发下一次通知，仅在需要时写回。

## 清理并重新生成笔记摘要
笔记列表可以缓存正文的前 40 个字符。下面的模块在第一次读取摘要时生成缓存，清理后再次读取会从保存的正文生成相同的摘要。产品使用这项功能只需接入核心和模型契约。

```js [notes.cjs]
const { createCacheCleanup } = require('@rain-noyau/core')
const { defineModel } = require('@rain-noyau/extension-contract')

const Note = defineModel('note', { body: '' })
const Preview = defineModel('preview', { note: '', text: '' })

module.exports = {
  id: 'notes',
  models: [Note, Preview],
  operations: {
    create(body, use) {
      return use(Note).create({ body }).$ref
    },
    preview(ref, use) {
      const previews = use(Preview)
      const [cached] = previews.get({ note: ref })
      if (cached) return cached.text
      const [note] = use(Note).get({ $ref: ref })
      if (!note) return null
      return previews.create({ note: ref, text: note.body.slice(0, 40) }).text
    },
    clearCache: createCacheCleanup([Preview]),
  },
}
```

将这个模块加入产品入口的 `modules`，在桌面或 Server 页面的前端代码中运行以下示例。

```js
import { callOperation } from '@rain-noyau/extension-contract/client'

const { data: ref } = await callOperation('notes', 'create', '今天拍了一张照片。')
console.log((await callOperation('notes', 'preview', ref)).data) // 今天拍了一张照片。
console.log((await callOperation('notes', 'clearCache')).data)   // 新资料目录返回 1
console.log((await callOperation('notes', 'preview', ref)).data) // 今天拍了一张照片。
```


## 恢复时跳过旧任务 {#restore}

将下面的模块加入产品入口，将 `queue:work` 的 `status` 字段加入导出范围。

```js
import { defineModel } from '@rain-noyau/extension-contract'

const Work = defineModel('work', { status: 'pending' })
export const queue = {
  id: 'queue',
  models: [Work],
  operations: {
    add(_, use) { return use(Work).create({}) },
    list(_, use) { return use(Work).get({}) },
  },
  afterRestore(use) {
    use(Work).update({ status: 'pending' }, { status: 'skipped' })
  },
}
```

调用 `queue/add` 后导出。另一端接管原目录时，`queue/list` 仍能查到 `pending` 的记录。将导出包恢复到空目录后，同一条记录保留原引用，状态为 `skipped`。
