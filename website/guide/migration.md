# 迁移历史资料

假设产品在 v1 用 `note.json` 保存笔记。v2 将 `text` 改名为 `body`，v3 给笔记增加标签。把两个步骤写在两端共用的产品入口中，桌面 App 和独立 Server 下次打开旧目录时就会依次执行。

在已接入 `@rain-noyau/core` 的产品目录中，将下面的脚本保存为 `migrate.cjs`。第一个参数指定样本路径。第一次运行请指定一个尚不存在的目录，脚本会创建一份 v1 样本。后续运行指定同一路径即可重开那份资料。

```js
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

运行 `node migrate.cjs notes-success`，会打印 `{ body: '交接笔记', tags: [] }`。再次执行同一条命令，仍然读到同一条笔记。

## 验证失败后重试

用另一份样本依次运行以下命令，每一步都使用 `notes-retry` 目录。

| 命令 | 预期结果 |
| --- | --- |
| `node migrate.cjs notes-retry --fail` | 第二步失败，提示“标签转换失败”和“已恢复资料版本 v1”。`notes-retry/data/note.json` 的内容仍为 `{"text":"交接笔记"}`。 |
| `node migrate.cjs notes-retry` | 故障已解除，默认启动仍提示上次失败。 |
| `node migrate.cjs notes-retry --retry` | 明确重试，从 v1 重新迁移并打印 `{ body: '交接笔记', tags: [] }`。 |

产品可在用户选择重试后，将 `{ retryMigration: true }` 传给本次启动的 `openProduct()` 或 `runDesktop()`。独立 Server 使用第四个参数，例如 `serve(product, directory, 3210, { retryMigration: true })`。

[产品入口和升级确认 API](../api/product-entry.md#migration)
