# Noyau

Noyau 是一个 Node.js 与 TypeScript 双端框架。最小笔记产品用同一份产品入口在 Electron 主窗口和 Fastify 本机网页编辑资料。

## 运行最小笔记

在仓库根目录使用 Node.js 24 LTS 和 pnpm 11 安装依赖并构建。

```sh
pnpm install --frozen-lockfile
pnpm --filter @noyau-example/desktop exec install-electron
pnpm build
```

构建会生成 Vue 和 React 两份笔记编辑页。默认使用 Vue，运行 `pnpm desktop --ui=react` 或 `pnpm serve --ui=react` 可选择 React。两端默认使用用户主目录下的 `.noyau/notes`。要指定其他目录，桌面使用 `pnpm desktop --data-dir="资料目录的绝对路径"`，Server 使用 `pnpm serve "资料目录的绝对路径"`。

| 运行端 | 启动命令 | 操作入口 | 退出方式 |
| --- | --- | --- | --- |
| 桌面 App | `pnpm desktop` | Electron 主窗口 | 关闭窗口 |
| 独立 Server | `pnpm serve` | 浏览器打开终端显示的地址，默认 `http://127.0.0.1:3210` | 在终端按 Ctrl+C |

输入标题“首条笔记”和正文“原文 A”，点击“保存”。看到“已保存”后退出，用相同命令和资料目录重开，页面应读回这两个值。两个运行端和两种编辑器可轮流打开同一资料目录。

## 接入 Vue 或 React 页面

先用前端项目自己的构建命令生成静态文件，然后将产品入口的 `page` 指向含有 `index.html` 的构建目录。例如 Vite 的默认输出是 `dist/`。这个目录就是站点根目录，JS 分块、CSS、图片和字体都由当前运行端提供。前端使用根路径部署。浏览器打开或刷新 `/notes/first` 等无扩展名的页面地址时会返回入口 HTML。`/api/` 留给业务请求。用户资料目录放在公开构建目录之外。[Vue 编辑器](src/examples/notes/ui/vue/Editor.vue) · [React 编辑器](src/examples/notes/ui/react/main.jsx)

产品入口声明页面构建目录和要加载的业务模块。桌面 App 调用 `runDesktop(product, directory)`，独立 Server 调用 `serve(product, directory, port)`。两端的 `directory` 都指向保存 SQLite 文件的资料目录。[笔记产品入口](src/examples/notes/index.ts)

```ts
import { resolve } from 'node:path'
import type { ProductEntry } from '@noyau/extension-contract'
import { noteModule } from './note-module'
import { tasks } from './tasks'

export const product: ProductEntry = {
  page: resolve('dist'),
  modules: [noteModule, tasks],
}
```

## 业务模块和扩展

产品模块和扩展包都导出 `ProductModule`。每个模块注册自己的业务模型和操作。用普通对象的默认值描述一个模型，例如一项待办有标题、完成状态和分类。

```ts
import { defineModel, InvalidDraft, type ProductModule } from '@noyau/extension-contract'

const Task = defineModel('task', { title: '', done: false, labels: [] })

export const tasks: ProductModule = {
  id: '@example/tasks',
  models: [Task],
  operations: {
    complete(title, use) {
      if (typeof title !== 'string') throw new InvalidDraft('需要待办标题')
      return use(Task).update({ title, done: false }, { done: true })
    },
    pending(_, use) {
      return use(Task).get({ done: false, labels: { contains: '工作' } })
    },
  },
}
```

一次操作中可以按业务字段创建、查询、修改或删除对象。例如，下面这段代码把所有带“工作”标签的未完成事项标记为完成。

```ts
const tasks = use(Task)
tasks.create({ title: '周报', labels: ['工作'] })
const where = { done: false, labels: { contains: '工作' } }
const pending = tasks.get(where, { orderBy: { title: 'asc' }, limit: 20, offset: 0 })
const completed = tasks.update(where, { done: true })
const removed = tasks.remove({ done: true, title: '周报' })
```

`create(字段)` 每次新增一个对象，省略的字段取默认值，并返回创建的对象。`get(where)` 返回所有匹配对象组成的数组，无匹配时返回 `[]`。可选的第二个参数支持排序和分页。`update(where, 改动)` 只更新传入的字段，`remove(where)` 删除匹配对象，两者都返回命中数量，无匹配时返回 `0`。

条件对象中的字段按“且”组合。文本、数值和布尔值按相等匹配。文本列表可以用 `{ contains: '工作' }` 判断是否包含某个值，也可以传整个列表精确匹配顺序和重复项。显式传 `{}` 匹配当前模型的所有对象。要精确选中页面上的某一条同名记录，也可以用 `objectRef(选中的对象)` 生成条件。

一个模块可注册多个模型。不同模块可以使用同一个模型名、字段名和筛选条件，各自只能访问当前模块注册的模型。一次操作成功后，它对多个模型的修改一起生效，抛错时一起回滚。框架负责资料目录中的持久化、关联和查询索引。[笔记模型与操作](src/examples/notes/note-module.ts)

Vue 和 React 页面都可以通过同一个浏览器接口调用操作。[笔记操作](src/examples/notes/note-module.ts) · [两个编辑器共用的调用逻辑](src/examples/notes/ui/editor.js)

```ts
import { callOperation } from '@noyau/extension-contract/client'

await callOperation('notes', 'create', { title: '首条笔记', body: '原文 A', tags: ['工作'] })
const { data: notes } = await callOperation('notes', 'get', { title: '首条笔记' })
const { data: count } = await callOperation('notes', 'update', {
  where: { title: '首条笔记', tags: { contains: '工作' } }, changes: { body: '修订稿' },
})
const page = await callOperation('notes', 'list', { tag: '工作', limit: 20, offset: 0 })
const pending = await callOperation('@example/tasks', 'pending')
```

接口通过 `POST /api/modules/<模块标识>/<操作名>` 提交 JSON，两段名称分别进行 URL 编码。成功回执包含 `{ data, version }`，无返回值的操作得到 `data: null`。产品抛出 `InvalidDraft` 时返回 HTTP 400。两端的请求体上限默认都是 1 MiB，产品可通过 `maxDraftBytes` 指定 UTF-8 字节上限。

## 一次笔记保存如何经过两端共用的代码

Vue 和 React 编辑器保存新笔记时调用 `notes.create`。编辑已有笔记时，编辑器把所选笔记的条件和修改过的字段传给 `notes.update`。页面向当前站点发送请求。桌面由 Electron 的 `noyau://product/` 协议处理器接收，独立 Server 由 Fastify 接收，两者都交给 `@noyau/core` 的 `session.handle`。[桌面入口](src/packages/desktop/index.ts) · [Server 入口](src/packages/server/index.ts)

批量更新或删除与同一操作中的其他修改一起提交。事务提交后页面收到成功回执，另一端接管同一资料目录即可读回结果。示例可以新建、选择、修改和删除笔记，同名笔记可以分别编辑。[笔记模块](src/examples/notes/note-module.ts) · [保存事务](src/packages/core/database.ts)

`notes.list` 按更新时间降序分页，返回笔记引用、标题和更新时间，支持传入 `tag` 筛选。每页默认 20 条，`limit` 可取 1 到 100，`offset` 默认 0。

## 验收

构建后在安装了 Google Chrome 的机器上运行 `pnpm test`，无显示器的 Ubuntu 使用 `xvfb-run -a pnpm test`。验收从 Electron 主窗口和 Fastify 的本机网页分别打开 Vue、React 生产构建，验证独立 CSS、页面导航、保存、退出和重开。测试还覆盖跨端接管同一资料目录、模块隔离、并发写入、失败回滚和扩展注册。[GitHub Actions](.github/workflows/basic-read-write.yml)
