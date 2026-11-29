---
aside: false
---

# 业务模块 HTTP 端点

桌面 App 和独立 Server 共用这套模块请求格式。前端也可使用[客户端方法 callOperation()](../client.md#call-operation)。

## POST /api/modules/:module/:operation {#call-operation}

将模块标识和操作名分别作为 URL 路径段编码。请求头使用 `Content-Type: application/json`。正文是传给操作的 JSON 值，无参数时发送 `null`。

例如，产品已注册 `app` 模块的 `info` 操作时，页面可以读取应用名称。

```js
const response = await fetch('/api/modules/app/info', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: 'null',
})
if (!response.ok) throw new Error(await response.text())
const { data, version } = await response.json()
```

成功响应为 `{ data, version }`。`data` 是操作结果，`version` 是框架的版本字符串。独立 Server 的局域网访客须满足当前访问设置。

| 状态码 | 含义 |
| --- | --- |
| 400 | 请求正文无效，或模块拒绝输入 |
| 403 | 当前入口或访客凭据无权调用 |
| 404 | 找不到模块或操作 |
| 405 | 已注册的业务操作需要 POST |
| 413 | 正文超过产品配置的 `maxDraftBytes` |
| 415 | 请求正文的媒体类型不正确 |
