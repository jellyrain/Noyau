# Attachments HTTP 端点

## 保存和读取

使用 `Content-Type: application/json` 提交正文。成功响应包含 `data` 和 `version`。例如，下列请求保存字节 `00 01 ff`。

```http
POST /api/modules/attachments/save
Content-Type: application/json

{"content":"AAH/"}
```

返回的 `data` 为 `26a66b061e8f48f39927c312f25293959729eee95978e2892d49d3512a5cc092`。用同一引用读取原件。

```http
POST /api/modules/attachments/read
Content-Type: application/json

{"ref":"26a66b061e8f48f39927c312f25293959729eee95978e2892d49d3512a5cc092"}
```

成功时 `data` 为 `"AAH/"`。引用格式正确但原件不存在时，`data` 为 `null`。Base64 内容或引用格式无效时返回 400。请求正文超过 [maxDraftBytes](../../api/product-entry.md#product-entry) 时返回 413，计算大小时包含 Base64 编码和 JSON 结构。

## 访问资源地址

```http
GET /api/attachments/26a66b061e8f48f39927c312f25293959729eee95978e2892d49d3512a5cc092
```

成功时返回 200，类型为 `application/octet-stream`，正文为原始的三个字节。`HEAD` 返回相同状态，无正文。响应带有 `Cache-Control: no-store` 和同源资源限制。路径只接受内容摘要，不接受本机路径或下载地址。

资源地址、保存和读取都遵守当前运行端的访问规则。启用临时 key 校验后，局域网访客通过验证才能访问。无权限时返回 403。资源地址中引用格式错误、当前资料没有该原件或产品未注册扩展时返回 404。

[安装与接入](./index.md) · [方法与模块操作](./api.md)
