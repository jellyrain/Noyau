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

[局域网访问与验证前端](./system-access.md)
