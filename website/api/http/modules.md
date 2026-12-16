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

宿主在执行[管理操作](../product-entry.md#management-access)前核对当前入口。权限不足时返回 HTTP 403，操作不会执行。直接发起请求和页面调用遵守同一规则，正文、查询参数和请求头均不能指定后台身份。

| 状态码 | 含义 |
| --- | --- |
| 400 | 请求正文无效，或模块拒绝输入 |
| 403 | 当前入口或访客凭据无权调用 |
| 404 | 找不到模块或操作 |
| 405 | 请求方法不适用于此操作 |
| 409 | 导入目标已有资料，需要用户确认整份替换 |
| 413 | 正文超过产品配置的 `maxDraftBytes` |
| 415 | 请求正文的媒体类型不正确 |
| 503 | 会话已停止受理操作，或升级仍在等待确认 |
| 507 | 资料目录空间不足 |

收到 4xx 响应或响应头 `noyau-operation-outcome: rejected` 时，框架已明确拒绝操作。如果丢失回执，请先读回业务结果再决定是否重试。参阅 [OperationError](../client.md#operation-error)。

## GET /api/modules/:module/:operation {#observe}

对模块列入 `observable` 的读取操作发起 GET，请求无需正文。若读取操作同时列入 `management`，宿主会在等待变更前检查与 POST 相同的权限，未授权时返回 HTTP 403。响应含 `{ data, version, revision }`，其中 `revision` 是当前运行实例为模块分配的不透明标记。下一次请求可以用 `?since=<编码后的 revision>` 等待已提交的变更。标记过期时立即返回当前快照，标记仍有效且本轮等待结束时返回 HTTP 204。收到 204 后可以带原标记继续等待。[主题端点示例](../../extensions/theme/http.md)
