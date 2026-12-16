# 迁移历史资料

当你改变资料格式时，在产品入口里声明每一步转换。即使跨越多个版本，任一步失败都会恢复到迁移前的起点。只升级框架时，可以直接[复验旧资料](../examples/compatibility.md)。

## 把 v1 笔记迁移到 v3

假设产品在 v1 用 `note.json` 保存笔记。v2 将 `text` 改名为 `body`，v3 给笔记增加标签。把两个步骤写在两端共用的产品入口中，桌面 App 和独立 Server 下次打开旧目录时就会依次执行。

在已接入 `@rain-noyau/core` 的产品目录中，将下面的脚本保存为 `migrate.cjs`。第一个参数指定样本路径。第一次运行请指定一个尚不存在的目录，脚本会创建一份 v1 样本。后续运行指定同一路径即可重开那份资料。

```js [migrate.cjs]
const fs = require('node:fs')
const { join, resolve } = require('node:path')
const { openProduct } = require('@rain-noyau/core')

const root = resolve(process.argv[2])
const page = join(root, 'page')
const directory = join(root, 'data')
const product = { page, modules: [] }

function read(dir) {
  return JSON.parse(fs.readFileSync(join(dir, 'note.json'), 'utf8'))
}
function write(dir, note) {
  fs.writeFileSync(join(dir, 'note.json'), JSON.stringify(note))
}
if (!fs.existsSync(root)) {
  fs.mkdirSync(page, { recursive: true })
  fs.writeFileSync(join(page, 'index.html'), '<h1>笔记</h1>')
  openProduct(product, directory).close()
  write(directory, { text: '交接笔记' })
}

product.migration = {
  version: 3,
  steps: {
    1(dir) { write(dir, { body: read(dir).text }) },
    2(dir) {
      write(dir, { ...read(dir), tags: [] })
      if (process.argv.includes('--fail')) throw new Error('标签转换失败')
    },
  },
  validate(dir) {
    const note = read(dir)
    if (typeof note.body !== 'string' || !Array.isArray(note.tags)) {
      throw new Error('笔记缺少正文或标签')
    }
  },
}

try {
  const session = openProduct(product, directory, { retryMigration: process.argv.includes('--retry') })
  try { console.log(read(directory)) } finally { session.close() }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
```

## 检查迁移结果

在产品目录运行以下命令。

```sh
node migrate.cjs notes-success
```

终端会打印 `{ body: '交接笔记', tags: [] }`。再次执行同一条命令，仍然读到同一条笔记。

## 验证失败后重试

用另一份样本依次运行以下命令，每一步都使用 `notes-retry` 目录。

| 命令 | 预期结果 |
| --- | --- |
| `node migrate.cjs notes-retry --fail` | 第二步失败，提示“标签转换失败”和“已恢复资料版本 v1”。`notes-retry/data/note.json` 的内容仍为 `{"text":"交接笔记"}`。 |
| `node migrate.cjs notes-retry` | 故障已解除，默认启动仍提示上次失败。 |
| `node migrate.cjs notes-retry --retry` | 明确重试，从 v1 重新迁移并打印 `{ body: '交接笔记', tags: [] }`。 |

产品可在用户选择重试后，将 `{ retryMigration: true }` 传给本次启动的 `openProduct()` 或 `runDesktop()`。独立 Server 使用第四个参数，例如 `serve(product, directory, 3210, { retryMigration: true })`。

迁移字段和恢复错误见 [migration 与 openProduct()](../api/session.md#migration)。

同时更换程序时，请通过[固定入口升级与回档](./upgrade.md)。即使资料版本不变，首次启动也须在原目录读到预期结果，确认成功后才放行写入和后台任务。

## 给已有记录加上业务唯一键 {#unique-keys}

假设同一作品的第一季被登记了两次。产品希望保留观看进度较高的那条记录，继续用原来的 `$ref` 引用它。可以在迁移步骤里用旧模型查询和删除记录，再由目标模型检查所有业务唯一键。

在已接入 `@rain-noyau/core` 和 `@rain-noyau/extension-contract` 的项目中，新建 `migrate-keys.cjs`。脚本每次使用独立的临时目录。

```js [migrate-keys.cjs]
const { mkdtempSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { openProduct } = require('@rain-noyau/core')
const { defineModel } = require('@rain-noyau/extension-contract')

const page = mkdtempSync(join(tmpdir(), 'season-page-'))
const directory = mkdtempSync(join(tmpdir(), 'season-data-'))
writeFileSync(join(page, 'index.html'), '观看进度')
const OldSeason = defineModel('season', { work: '', season: 0, episode: 0 })
const Season = defineModel('season', OldSeason.defaults, { unique: [['work', 'season']] })

function catalog(model) {
  return {
    id: 'catalog',
    models: [model],
    operations: {
      save(episode, use) {
        return use(model).create({ work: '星空', season: 1, episode })
      },
      list(_, use) { return use(model).get({}) },
    },
  }
}

async function call(session, operation, input = null) {
  const response = await session.handle(new Request('http://localhost/api/modules/catalog/' + operation, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  }))
  if (!response.ok) throw new Error(await response.text())
  return (await response.json()).data
}

const migration = {
  version: 2,
  steps: {
    1(_, use) {
      const seasons = use('catalog', OldSeason)
      const rows = seasons.get({ work: '星空', season: 1 }, { orderBy: { episode: 'desc' } })
      if (process.argv.includes('--skip')) return
      for (const row of rows.slice(1)) seasons.remove({ $ref: row.$ref })
    },
  },
  validate() {},
}

async function main() {
  const old = openProduct({ page, modules: [catalog(OldSeason)] }, directory)
  let latest
  try {
    await call(old, 'save', 3)
    latest = await call(old, 'save', 9)
  } finally { await old.close() }

  const next = openProduct({ page, modules: [catalog(Season)], migration }, directory)
  try {
    const rows = await call(next, 'list')
    console.log(rows.length, rows[0].episode, rows[0].$ref === latest.$ref)
  } finally { await next.close() }
}

main().catch(error => console.error(error.message))
```

运行 `node migrate-keys.cjs`，终端打印 `1 9 true`，表示只保留看到第 9 集的记录，引用未变。运行 `node migrate-keys.cjs --skip` 跳过去重，终端会提示“业务唯一键冲突”和“已恢复资料版本 v1”。跨版本迁移也会回到第一步之前。

示例只处理一部作品的一季。实际产品需要按自己的规则处理每一组重复记录。若其他记录引用了准备删除的记录，请在同一步中把引用更新为保留记录的 `$ref`。导出时别忘了[选齐业务唯一键字段](../extensions/transfer/index.md#unique-keys)。

## 只升级 Noyau 后复验旧资料

保留旧资料目录的副本和旧版导出包。分别在桌面和浏览器中读回已知的标题和正文，再核对附件。[运行历史资料兼容性测试](../examples/compatibility.md)

<span id="何时补充样本"></span>新增需要单独兼容的读取路径时，按[补充样本的步骤](../examples/compatibility.md#何时补充样本)保留真实产物和预期值。
