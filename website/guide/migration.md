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

同时更换程序时，请通过[固定入口升级与回档](./upgrade.md)。即使资料版本不变，首次启动也须在原目录读到预期结果，确认成功后才放行写入和后台任务。

## 只升级 Noyau 后复验旧资料

如果产品的代码和业务结构相同，可以用历史样本核对新版 Noyau 能否读回原值。在已能运行最小笔记测试的 Noyau 源码仓库根目录执行以下命令。Linux 无桌面环境时，用 `xvfb-run -a` 运行第二条命令。

```sh
pnpm build
node --test tests/historical-compatibility.test.cjs
```

测试会打开桌面主窗口和独立 Server 的本机网页。每端各打开两份旧资料目录的独立副本，再分别把三个旧导出包导入各自的空目录。每次都在产品页核对标题和完整正文。两端应各通过五个场景。

| 生成版本 | 样本及读取路径 | 预期标题 |
| --- | --- | --- |
| 引入 Transfer 的开发提交 `446f44c`（包版本 0.1.0） | `format-1/data` 保留早期的目录锁文件。`format-1/notes.jsonl` 走格式 1 明文导入，只能导入空目录。 | 第一份交接笔记 |
| v0.4.0（`ca3bf26`） | `v0.4.0/data` 包含用于导入恢复的目录锁库。`notes.jsonl` 走格式 2 的 SHA-256 校验，`notes.gcm` 用样本口令「历史样本口令」解密后再校验。 | 第四版交接笔记 |

完整正文、样本路径和生成提交保存在仓库的 [样本清单](https://github.com/jellyrain/Noyau/blob/dev/tests/fixtures/history/samples.json)。复验自己产品的历史资料时，也先复制旧目录，给每次导入准备独立的空目录，再从平时使用的产品页面核对保存时的已知值。

### 何时补充样本

v0.4.0 与 v0.5.0 的笔记存储格式和导出包读取路径相同，共用 v0.4.0 样本。新增一条需要单独兼容的读取路径时，用曾写出该格式的框架运行同一份最小测试产品，将实际产物和预期值一起保留。若旧架构存在严重问题，确需停止支持某种格式，应公布原因、受影响的格式及版本范围，并在写入前停止，保留原资料。

要复现已有样本，请在单独目录检出清单中的**精确生成提交**并完成该版本的构建。在当前仓库根目录运行下面的命令，将第一个路径替换为旧版源码目录，第二个路径指向已有的空目录。

```sh
node tests/fixtures/history/generate.cjs ../Noyau-v0.4.0 ../history-output
```

脚本用旧版框架保存并读回笔记，再用同一会话导出。生成的对象引用和加密随机数会变化，产品页读到的标题和正文应与清单一致。
