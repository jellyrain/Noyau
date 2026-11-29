# 产品声明

## ProductEntry {#product-entry}

从 `@rain-noyau/extension-contract` 导入此类型。桌面 App 和独立 Server 接收相同结构的产品入口。

```ts
interface ProductEntry {
  page: string
  verificationPage?: string
  modules: readonly ProductModule[]
  maxDraftBytes?: number
}
```

| 字段 | 用途 |
| --- | --- |
| `page` | 包含 `index.html` 的前端构建目录。两端都从这里加载页面。 |
| `verificationPage` | 可选。独立 Server 在局域网访客通过验证前提供的独立前端构建目录，包含 `index.html` 和验证所用的静态资源。省略时，未验证访客访问产品返回 403。桌面 App 仅使用 `page`。 |
| `modules` | 要注册的业务模块列表。`system` 是内置模块的保留标识。每个业务模块使用唯一的 `id`，页面用这个标识调用它的操作。 |
| `maxDraftBytes` | 单次业务模块请求正文的字节数上限，须为正的安全整数。默认值为 1,048,576（1 MiB），超限请求返回 HTTP 413。 |

[接入页面与业务模块](../guide/product-entry.md)

## 为模块声明快照模型 {#snapshot-models}

业务操作通过 `use(model)` 读写本模块注册的模型。需要跨模块复制资料的扩展可以在 `ProductModule.snapshotModels` 中显式列出 `模块标识:模型名称`。这些模型必须已注册到同一个产品入口。

```ts
interface SnapshotRecord {
  model: string
  ref: string
  fields: Record<string, Json>
}

interface ModelSnapshot {
  read(model: string): Iterable<SnapshotRecord>
  restoreIntoEmpty(): (record: SnapshotRecord) => void
  replaceAll(): (record: SnapshotRecord) => void
}
```

核心调用模块操作时，通过第三个参数提供当前事务的 `ModelSnapshot`。`read()` 按批次迭代所声明模型的记录，每条包含字段及原始引用。`restoreIntoEmpty()` 检查资料目录为空，返回一个逐条写入的函数。写入时保留原始引用，使用模型默认值补齐省略的字段。模块操作成功后一起提交，操作抛错时一起回滚。操作结束后，快照接口随事务失效。

在用户确认整份替换后可以调用 `replaceAll()`。每次模块操作仅可调用一次。它返回逐条写入新资料的函数，先前取得的集合、已开始读取的快照迭代器和写入函数随即失效。需要继续读取或写入时，请重新取得集合或迭代器。

当前操作成功时，核心发布整份新资料，同时移除旧资料目录中的其他内容。任一记录无效而导致操作抛错时，核心丢弃暂存资料。运行端在完成切换前强制退出时，下次打开目录会先恢复，再受理操作。

接入手动导出时，`createTransferModule()` 会从产品提供的字段规则生成这份模型声明。[手动导出与导入](./transfer.md)

[局域网访问与验证前端](./system-access.md)
