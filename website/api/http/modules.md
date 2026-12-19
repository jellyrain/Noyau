# 业务模块 HTTP 端点

桌面 App 和独立 Server 共用这套模块请求格式。前端也可使用[客户端方法 callOperation()](../client.md#call-operation)。

## POST /api/modules/:module/:operation {#call-operation}

将模块标识和操作名分别作为 URL 路径段编码。请求头使用 `Content-Type: application/json`。正文是传给操作的 JSON 值，无参数时发送 `null`。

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

对模块列入 `observable` 的读取操作发起 GET，请求无需正文。若读取操作同时列入 `management`，宿主会在等待变更前检查与 POST 相同的权限，未授权时返回 HTTP 403。

| 查询参数 | 用法 |
| --- | --- |
| `input` | 仅在操作列入 `observableInputs` 后可用。传入经 URL 编码的 JSON 值，省略时传给操作的是 `null`。不要在 URL 中传递凭据等敏感信息。 |
| `since` | 上次读取相同模块、操作和参数时返回的 `revision`。首读、切换参数和重连时省略。 |

成功响应含 `{ data, version, revision }`。`revision` 是当前运行实例为模块分配的不透明标记。省略标记或标记过期时直接返回当前快照，标记仍有效且本轮等待结束时返回 HTTP 204。收到 204 后带原参数和标记继续等待。

操作不接受参数、`input` 不是有效的 JSON 或操作拒绝输入时返回 HTTP 400。解码后的参数超过 `maxDraftBytes` 时返回 HTTP 413。

[通用客户端](../client.md#watch-operation) · [任务状态和进度](../../extensions/tasks/http.md#observe) · [推送状态](../../extensions/push/http.md#observe) · [主题端点](../../extensions/theme/http.md)
