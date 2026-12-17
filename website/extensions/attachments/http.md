# Attachments HTTP 端点

## 保存和读取

使用 `Content-Type: application/json` 提交正文。成功响应包含 `data` 和 `version`。

| 请求 | 正文类型 | 返回的 `data` |
| --- | --- | --- |
| `POST /api/modules/attachments/save` | `{ content: string }`，标准 Base64 | 原件的 SHA-256 摘要字符串 |
| `POST /api/modules/attachments/read` | `{ ref: string }`，原件摘要 | 原件的 Base64 字符串或 `null` |

引用格式正确但原件不存在时，`data` 为 `null`。Base64 内容或引用格式无效时返回 400。请求正文超过 [maxDraftBytes](../../api/product-entry.md#product-entry) 时返回 413，计算大小时包含 Base64 编码和 JSON 结构。

## 访问资源地址

`GET /api/attachments/:ref` 成功时返回 200，类型为 `application/octet-stream`，正文为原始文件字节。`HEAD` 返回相同状态，无正文。响应带有 `Cache-Control: no-store` 和同源资源限制。路径只接受内容摘要，不接受本机路径或下载地址。

资源地址、保存和读取都遵守当前运行端的访问规则。启用临时 key 校验后，局域网访客通过验证才能访问。无权限时返回 403。资源地址中引用格式错误、当前资料没有该原件或产品未注册扩展时返回 404。

[安装与接入](./index.md) · [方法与模块操作](./api.md)
