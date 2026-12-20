# 扩展包请求与响应示例

以下请求在产品页同源发送，POST 使用 `Content-Type: application/json`。先注册对应模块，并按需为本机入口授权。文件摘要和回执来自各自的示例，使用时换成当前运行端实际返回的值。

## 附件 · 保存并读回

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

### 访问资源地址

```http
GET /api/attachments/26a66b061e8f48f39927c312f25293959729eee95978e2892d49d3512a5cc092
```

成功时返回 200，类型为 `application/octet-stream`，正文为原始的三个字节。`HEAD` 返回相同状态，无正文。响应带有 `Cache-Control: no-store` 和同源资源限制。路径只接受内容摘要，不接受本机路径或下载地址。

资源地址、保存和读取都遵守当前运行端的访问规则。启用临时 key 校验后，局域网访客通过验证才能访问。无权限时返回 403。资源地址中引用格式错误、当前资料没有该原件或产品未注册扩展时返回 404。

## 缓存 · 查看用量和限制容量

```http
POST /api/modules/cache/stats
Content-Type: application/json

null
```

成功响应包含 `version` 和 `data`。以下 `data` 表示一个只声明了缩略图缓存的产品，当前没有容量上限。

```json
{
  "capacity": null,
  "bytes": 512,
  "categories": [{ "category": "thumbnail", "files": 1, "bytes": 512 }]
}
```

### 设置容量

```http
POST /api/modules/cache/setCapacity
Content-Type: application/json

{"bytes":1048576}
```

设置 1 MiB 上限。请求体为 `{"bytes":null}` 时取消限制。数值为负、带小数或超出安全整数范围时返回 400。成功时 `data` 为设置并淘汰后的统计。

### 清理缓存

```http
POST /api/modules/cache/clear
Content-Type: application/json

{"category":"thumbnail"}
```

传入未声明的类别返回 400。请求体为 `null` 时清理全部已声明类别。成功时 `data` 为清理后的统计。正在读取的文件仍计入占用。

## 任务 · 读取执行历史

在共享产品入口注册 Tasks 后，从产品页向该端点发送请求。请求正文使用 `null`，请求头设置 `Content-Type: application/json`。

```js
const response = await fetch('/api/modules/tasks/list', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: 'null',
})
console.log(await response.json())
```

成功时返回 HTTP 200。`data` 是本资料目录中各次触发的记录数组，`version` 是当前框架版本。空目录的 `data` 为 `[]`。下面是一条已完成记录的响应示例。

```json
{
  "data": [{
    "id": "tasks:run/20cb33f2-410c-46ac-bc45-d5ca16630164",
    "name": "record-uptime",
    "status": "completed"
  }],
  "version": "0.8.0"
}
```

## 推送 · 配置群聊并核对回执

向 `POST /api/modules/push/configure` 提交下列正文之一。第一种使用 OneBot，第二种使用 QQ 官方机器人。请改用自己配置的目标和凭据引用。

```json
{"channel":"qq-onebot","target":{"group_id":100},"credentialRef":"bot"}
```

```json
{
  "channel": "qq-bot",
  "target": { "appId": "10001", "group_openid": "Team_A" },
  "credentialRef": "notice"
}
```

向 [push/send](../../extensions/push/http.md) 发出消息后，返回的记录可能如下。渠道接受了消息，实际送达情况还需在对应会话核对。

```json
{
  "version": "0.8.0",
  "data": {
    "id": "push:delivery/44d89cb3-e57f-43a7-87a6-0d1b1cc18a32",
    "channel": "inbox",
    "target": "值班组",
    "result": { "status": "accepted", "receipt": "42" }
  }
}
```

## 凭据 · 撤销本机值

调用 [credentials/remove](../../extensions/credentials/http.md) 后，如果没有外部来源可用，返回的 `data` 会显示该凭据已不可用。

```json
{
  "ref": "bot",
  "available": false,
  "reason": "凭据缺失，请重新授权",
  "exportable": false
}
```

## 备份 · 选择导出范围

向 [transfer/export](../../extensions/transfer/http.md#export) 提交以下正文，仅导出带「设置」标记的字段。

```json
{ "tags": ["设置"] }
```

要把选中的本机凭据一并导出，使用 [transfer/exportCredentials](../../extensions/transfer/http.md#export-credentials)。请换用自己的口令。

```json
{ "tags": ["设置"], "credentials": ["bot"], "passphrase": "仅供本机演示" }
```
