# 保存与读取资料

[记事页](./notepad.md)的记事页只保存一条笔记。第一次保存数据时，它会创建记录。再点一次「保存」，就会更新原来的记录。我们来看看这两步是怎么实现的，最后给记事页加一个清空操作。

## 声明模型和读写操作

打开项目根目录里的 `notes.cjs`。如果你使用的是自己的项目，先安装与运行端同版本的 `@rain-noyau/extension-contract`，再把下面的内容保存为 `notes.cjs`。

<<< ../starter/hello-noyau/notes.cjs{js} [notes.cjs]

[`defineModel()`](../api/models.md#define-model) 声明要保存的字段。这里的笔记只有一个字段 `body`，默认值是空字符串。把模型放进 `models`，就能在操作中通过第二个参数 `use` 取得这个模型的集合。

### 打开页面时，读取笔记

`read` 用 [`get()`](../api/models.md#get) 查询笔记。`{}` 表示不限制条件，`limit: 1` 表示最多读一条。如果还没有记录，页面会得到空字符串。

### 点击保存时，创建或更新笔记

`save` 的第一个参数 `input` 来自页面。操作先检查正文是不是字符串，然后查询当前记录。

- 查不到记录时，[`create()`](../api/models.md#create) 新建一条笔记。
- 已有记录时，[`objectRef(current)`](../api/models.md#object-ref) 定位这条笔记，[`update()`](../api/models.md#update) 只修改它的正文。

同一个操作里的模型修改会一起提交。操作抛出错误时，本次修改一起撤销。例如，正文类型错误会抛出 `InvalidDraft`，页面收到 HTTP 400 和「正文必须是文字」。

## 注册模块

记事页的 `product.cjs` 已经注册了 `notes`。如果在自己的项目中接入，请把 `require('./notes.cjs')` 加到原有的 `modules` 数组中，保留页面目录和其他模块。

<<< ../starter/hello-noyau/product.cjs{js} [product.cjs]

## 从页面保存数据并读回 {#从页面保存和读取}

在项目根目录运行 `node server.cjs`。打开终端打印的本机地址，在浏览器控制台运行下面的代码。只在示例项目里试用，它会替换当前的笔记正文。

```js
async function notes(operation, input = null) {
  const response = await fetch('/api/modules/notes/' + operation, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (!response.ok) throw new Error(await response.text())
  return (await response.json()).data
}

await notes('save', { body: '周六去图书馆' })
console.log(await notes('read'))
await notes('save', { body: '周日去图书馆' })
console.log(await notes('read'))
```

<span id="读回已保存的文字"></span>

控制台先打印「周六去图书馆」，再打印「周日去图书馆」。刷新后，输入框里只会显示第二次保存的文字。

如果你的前端使用构建工具，可以直接调用 [`callOperation()`](../api/client.md#call-operation)。

```js
import { callOperation } from '@rain-noyau/extension-contract/client'

await callOperation('notes', 'save', { body: '周日去图书馆' })
const { data } = await callOperation('notes', 'read')
console.log(data)
```

::: tip 没看到「已保存」怎么办？
如果连接中断，可能只是回执丢失。先保留编辑框里的文字，再用另一个页面读回已保存的内容，核对后决定是否重新提交。参阅[保存结果待确认](../api/client.md#operation-error)。
:::

## 试着清空笔记 {#clear}

在 `notes.cjs` 末尾加上一个 `clear` 操作。这里用记录引用限制删除范围，[`remove()`](../api/models.md#remove) 返回实际删除的条数。

```js [notes.cjs]
module.exports.operations.clear = (_, use) => {
  const notes = use(Note)
  const [current] = notes.get({}, { limit: 1 })
  return current ? notes.remove(objectRef(current)) : 0
}
```

按 `Ctrl+C` 停服，再运行 `node server.cjs`。如果刷新过页面，先在控制台重新定义上面的 `notes()` 函数，然后执行以下两行。

```js
console.log(await notes('clear'))
console.log(await notes('clear'))
```

控制台依次打印 `1` 和 `0`。刷新页面，输入框已经空了。想限制谁能清空笔记，请看[限制操作权限](./management.md)。

## 区分保存失败和结果待确认

使用构建工具的页面可以捕获 [OperationError](../api/client.md#operation-error)。下面的代码调用本页的笔记模块。收到明确拒绝时显示原因，未收到回执时提醒用户重新读取笔记。

```js
import { callOperation, OperationError } from '@rain-noyau/extension-contract/client'

try {
  await callOperation('notes', 'save', { body: '今天的记录' })
  console.log('已保存')
} catch (error) {
  if (error instanceof OperationError && error.rejected) {
    console.error('保存被拒绝，' + error.message)
  } else {
    console.error('保存结果待确认，请重新读取笔记核对')
  }
}
```

## 接下来

- [筛选与分页](./filter-data.md)介绍怎样按时间和标题查找记录并显示总数。
- <span id="unique-keys"></span>[用业务唯一键防止重复登记](./unique-keys.md#unique-keys)，<span id="save-progress"></span>[更新进度或跳过重复提醒](./unique-keys.md#save-progress)，也可以<span id="batch"></span>[一次保存多条进度](./unique-keys.md#batch)。
- <span id="series"></span>[多季示例](./series.md)演示如何保存 JSON 数据、区分未知集数和零集。
