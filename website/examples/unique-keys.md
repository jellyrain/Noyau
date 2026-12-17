# 防止重复写入与批量保存

假设你在做一个追剧应用。用户可以反复更新同一季的进度，但重复检查更新时，同一集只应登记一次提醒。

用[记事页](./notepad.md)的项目就能试。以下操作都在 `hello-noyau` 目录中完成。

- 想让重复登记直接报错？[声明业务唯一键](#unique-keys)。
- 想在记录存在时更新或跳过？[选择 `upsert()` 或 `insertIgnore()`](#save-progress)。
- 想让几次修改一起成功或撤销？[使用 `batch()`](#batch)。

## 用业务唯一键防止重复登记 {#unique-keys}

如果要记录每部作品的各季进度，同一作品可以有多季，但同一季只能登记一次。你还可以为每季分配一个在这个模型中唯一的短名称。给 `defineModel()` 传入两组 `unique`，分别检查这两个条件。

新建 `catalog.cjs`，把 `require('./catalog.cjs')` 加到 `product.cjs` 的 `modules` 数组中，保留原有模块。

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

用 `node server.cjs` 重新启动 Server。打开终端打印的地址，在浏览器控制台运行下面的代码。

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

## 更新进度，跳过重复提醒 {#save-progress}

继续使用上面的 `catalog.cjs`。同一季的进度可以多次更新，同一集的提醒只登记一次。把下面的代码追加到文件末尾。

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

如果还要区分「尚未公布集数」和「已公布为零集」，可以运行[多季示例](./series.md)。
