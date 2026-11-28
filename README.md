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
    complete(input, use) {
      if (typeof input !== 'string') throw new InvalidDraft('需要待办标识')
      const tasks = use(Task)
      if (!tasks.get(input)) throw new InvalidDraft('找不到待办')
      tasks.save({ id: input, done: true })
    },
    pending(_, use) {
      return use(Task).find({ where: { done: false, labels: { contains: '工作' } } })
    },
  },
}
```

`save({ id, ...字段 })` 按 ID 创建或修改业务对象。第一次保存时，省略的字段使用模型的默认值。再次保存时，只更新传入的字段。`get(id)` 读取一个对象，找不到时返回 `undefined`。`remove(id)` 删除对象。`find` 支持字段相等、文本列表包含某个值、排序和分页。模型目前支持文本、有限数值、布尔值和文本列表。文本列表保留顺序与重复项，产品可以按业务规则去重。

一个模块可注册多个模型。不同模块可以使用同一个模型名、字段名和对象 ID，各自只能访问当前模块注册的模型。一次操作成功后，它对多个模型的修改一起生效，抛错时一起回滚。框架负责资料目录中的持久化、关联和查询索引。[笔记模型与操作](src/examples/notes/note-module.ts)

Vue 和 React 页面都可以通过同一个浏览器接口调用操作。[笔记操作](src/examples/notes/note-module.ts) · [两个编辑器共用的调用逻辑](src/examples/notes/ui/editor.js)

```ts
import { callOperation } from '@noyau/extension-contract/client'

await callOperation('notes', 'save', { id: 'first', title: '首条笔记', body: '原文 A', tags: ['工作'] })
const { data, version } = await callOperation('notes', 'read', 'first')
const page = await callOperation('notes', 'list', { tag: '工作', limit: 20, offset: 0 })
const pending = await callOperation('@example/tasks', 'pending')
```

接口通过 `POST /api/modules/<模块标识>/<操作名>` 提交 JSON，两段名称分别进行 URL 编码。成功回执包含 `{ data, version }`，无返回值的操作得到 `data: null`。产品抛出 `InvalidDraft` 时返回 HTTP 400。两端的请求体上限默认都是 1 MiB，产品可通过 `maxDraftBytes` 指定 UTF-8 字节上限。

## 一次笔记保存如何经过两端共用的代码

Vue 和 React 编辑器点击“保存”时都会调用上面的 `callOperation('notes', 'save', ...)`。页面向当前站点发送 `POST /api/modules/notes/save`。桌面由 Electron 的 `noyau://product/` 协议处理器接收，独立 Server 由 Fastify 接收。两者都把请求交给 `@noyau/core` 的同一个 `session.handle`。[桌面入口](src/packages/desktop/index.ts) · [Server 入口](src/packages/server/index.ts)

`notes.save` 把标题、正文和更新时间交给 `use(Note).save(...)`。传入 `tags` 时会同时更新这篇笔记的标签，省略时保留原有标签，传入 `[]` 则清空。一次保存提交后，页面收到成功回执。另一端打开同一资料目录后，`notes.read` 会读回正文和标签。[笔记模块](src/examples/notes/note-module.ts) · [保存事务](src/packages/core/database.ts)

`notes.list` 在资料目录内按标签筛选、按 `updatedAt` 降序分页，返回笔记标识、标题和更新时间。同一毫秒内保存的笔记按标识升序排列。`limit` 默认 20，可取 1 到 100，`offset` 默认 0。示例的 Vue 和 React 编辑页都编辑 `first` 这条笔记。

## 验收

构建后在安装了 Google Chrome 的机器上运行 `pnpm test`，无显示器的 Ubuntu 使用 `xvfb-run -a pnpm test`。验收从 Electron 主窗口和 Fastify 的本机网页分别打开 Vue、React 生产构建，验证独立 CSS、页面导航、保存、退出和重开。测试还覆盖跨端接管同一资料目录、模块隔离、并发写入、失败回滚和扩展注册。[GitHub Actions](.github/workflows/basic-read-write.yml)
