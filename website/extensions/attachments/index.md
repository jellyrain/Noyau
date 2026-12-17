# 附件与离线原件

将原件保存在资料目录里，业务记录只保存内容摘要。

[createAttachmentsModule 参数与返回值](./api.md) · [HTTP 端点](./http.md)

## 安装 {#安装}

```sh
pnpm add --save-exact @rain-noyau/attachments@0.7.1
```

## 注册模块 {#接入自己的产品}

从 `@rain-noyau/attachments` 导入 `createAttachmentsModule`。将返回的模块加入[产品入口](../../guide/product-entry.md)的 `modules`。

`createAttachmentsModule(fields)` 按 `模块标识:模型名称` 列出引用附件的字段。单个引用使用字符串，多个引用使用字符串数组，两者都可声明为可空。每个非空引用须指向已保存的原件。

| 需求 | 接口 | 结果 |
| --- | --- | --- |
| 保存原件 | `attachments.save` | 输入标准 Base64 内容，返回 64 位小写十六进制 SHA-256 摘要 |
| 读取内容 | `attachments.read` | 返回 Base64 字符串，原件不存在时为 `null` |
| 页面展示或下载 | `attachmentUrl(ref)` | 返回同源[资源地址](./http.md#访问资源地址)，支持 GET 和 HEAD |

## 引用校验

附件摘要标识文件内容，[$ref](../../api/models.md#object-ref) 标识业务记录。无效附件引用会使写入回滚。迁移或恢复时会校验必需的原件。要备份原件，请给[引用字段添加导出标记](../transfer/index.md#attachments)。

[示例 · 离线相册与原图](../../examples/extensions/attachments.md)
