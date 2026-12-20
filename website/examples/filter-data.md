# 筛选与分页

查询数据时，怎样把某天标题里带「长安」的更新找出来？每页显示 10 条，翻到最后一页时，还要知道当天共有多少条匹配记录。

使用[记事页](./notepad.md)的 `hello-noyau` 项目。下面会添加一个独立的模块，原来的笔记可以保留。

## 查询数据时复用筛选条件 {#复用筛选条件}

在项目根目录新建 `updates.cjs`。这个示例使用独立的示例模型，按整点各写入一条更新，再加入两条不符合条件的记录。

```js [updates.cjs]
const { defineModel } = require('@rain-noyau/extension-contract')

const Entry = defineModel('entry', { time: 0, title: '', read: false })
const start = Date.parse('2026-12-16T00:00:00+08:00')
const hour = 3600000
const where = {
  time: { gte: start, lt: start + 24 * hour },
  title: { contains: '长安' },
}

module.exports = {
  id: 'updates',
  models: [Entry],
  operations: {
    seed(_, use) {
      const entries = use(Entry)
      if (entries.count({})) return
      for (let i = 0; i < 23; i++) {
        entries.create({ time: start + i * hour, title: '长安十二时辰' })
      }
      entries.create({ time: start, title: '平安' })
      entries.create({ time: start + 24 * hour, title: '长安十二时辰' })
    },
    page(offset, use) {
      const entries = use(Entry)
      const rows = entries.get(where, { orderBy: { time: 'desc' }, offset, limit: 10 })
      return { total: entries.count(where), rows }
    },
    markRead(_, use) {
      return use(Entry).update(where, { read: true })
    },
  },
}
```

`gte` 包含当天零点，`lt` 排除次日零点。标题还须包含连续的「长安」两个字。两个条件同时成立，记录才会出现在列表中。要改为筛选英文标题并忽略大小写，可以把标题条件换成 `{ contains: 'episode', ignoreCase: true }`。

## 翻页并核对总数

把 `require('./updates.cjs')` 加到 `product.cjs` 的 `modules` 数组中。用 `node server.cjs` 重启 Server，打开终端打印的本机地址，在浏览器控制台运行下面的代码。

```js
async function updates(operation, input = null) {
  const response = await fetch('/api/modules/updates/' + operation, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (!response.ok) throw new Error(await response.text())
  return (await response.json()).data
}

await updates('seed')
for (const offset of [0, 10, 20]) {
  const { total, rows } = await updates('page', offset)
  console.log(rows.length, total)
}
```

控制台依次显示 `10 23`、`10 23`、`3 23`。`offset` 和 `limit` 只控制 [`get()`](../api/models.md#get) 返回哪些记录。[`count()`](../api/models.md#count) 使用同一个 `where`，始终统计全部匹配记录。

## 将全部匹配记录标为已读

接着在控制台运行以下代码。

```js
console.log(await updates('markRead'))
console.log((await updates('page', 20)).rows.map(row => row.read))
```

第一次调用返回 `23`，末页的三条记录都显示 `true`。如果要核对换端后的结果，退出 Server 并启动桌面 App，在开发者工具控制台重新定义 `updates()`，再读取末页。

[`update()`](../api/models.md#update) 和 [`remove()`](../api/models.md#remove) 都会处理所有符合 `where` 的记录。只想处理当前页中的某条记录时，请用 [`objectRef(row)`](../api/models.md#object-ref) 限定范围。
