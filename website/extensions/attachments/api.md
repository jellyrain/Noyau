# Attachments 方法与模块操作

以下方法从 `@rain-noyau/attachments` 导入，在产品入口中使用。

## createAttachmentsModule()

```ts
function createAttachmentsModule(
  fields: Readonly<Record<string, readonly string[]>>
): ProductModule
```

返回标识为 `attachments` 的模块。`fields` 按 `模块标识:模型名称` 列出引用附件的字段。引用使用原件的 SHA-256 摘要，格式是 64 个小写十六进制字符。资料库中的对象引用 `$ref` 仍用于识别业务记录。

```js
createAttachmentsModule({ 'albums:album': ['cover', 'photos'] })
```

`cover` 可以是字符串或可空字符串。可空字段没有原图时显式传 `null`。`photos` 可以是字符串列表，允许空列表和重复引用，也可声明为可空列表。每个非空值都必须引用已保存的原件，空字符串无效。模型未注册、字段不存在或声明了其他字段类型时，产品启动失败。

保存、更新或批量写入包含无效引用时，整个操作回滚。迁移及快照恢复提交前，核心检查所有已声明的引用，并核对每份必需原件的内容摘要。失败时保留原资料。扩展在普通读取时也校验内容。

## attachmentUrl()

```ts
function attachmentUrl(ref: string): string
```

传入附件引用，返回同源路径 `/api/attachments/<ref>`，供页面的 `img.src` 或 `fetch()` 使用。格式错误时抛出 `InvalidDraft`。生成路径不会读取资料，实际访问时才检查权限和原件是否存在。

## 模块操作

页面从 `@rain-noyau/extension-contract/client` 导入 `callOperation`。成功后 Promise 返回包含 `data` 和 `version` 的对象。后台调用 `runtime.call` 直接取得 `data`。

| 调用 | 返回的 `data` |
| --- | --- |
| `callOperation('attachments', 'save', { content })` | 附件引用字符串。`content` 是标准 Base64 字符串，需要保留末尾填充，不含数据 URL 前缀 |
| `callOperation('attachments', 'read', { ref })` | 指定原件的 Base64 字符串。当前资料中没有该原件时返回 `null` |

两个操作默认沿用业务操作的访问权限。需要限制为本机时，可以把操作列入 `management`，并在产品入口中[逐项授权](../../api/product-entry.md#management-access)。资源地址与 `read` 共用授权。

```js
const attachments = createAttachmentsModule({ 'notes:note': ['photo'] })
const product = {
  page,
  modules: [notes, { ...attachments, management: ['read', 'save'] }],
  managementAccess: { attachments: { read: 'local', save: 'local' } }
}
```

[安装与接入](./index.md) · [HTTP 端点](./http.md)
