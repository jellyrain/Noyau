# 前端调用与错误处理 {#前端模块调用}

## callOperation() {#call-operation}

从 `@rain-noyau/extension-contract/client` 导入。在产品页面里调用一个模块操作。桌面 App 与独立 Server 共用产品模块的调用方式。独立 Server 还提供 `system` 内置模块。

这类包导入需要前端构建工具处理。普通 HTML 页面可以直接用 [`fetch()` 调用 HTTP 端点](./http/modules.md)。

```ts
function callOperation<Result extends Json = Json>(
  module: string, operation: string, input?: Json
): Promise<{ data: Result; version: string }>
```

- `module` 是模块的 `id`，`operation` 是该模块注册的操作名。
- `input` 是传给操作的 JSON 值，省略时为 `null`。
- `data` 是操作的结果，`version` 是框架版本。收到失败的 HTTP 响应时，客户端抛出 `OperationError`，可从 `status` 读取状态码。

调用[管理操作](./product-entry.md#management-access)时，宿主根据产品入口指定的范围决定是否允许当前页面访问。被拒绝时，`callOperation()` 抛出 `status` 为 `403`、`rejected` 为 `true` 的 `OperationError`。

参阅 [system 内置模块](./system-access.md) 查看本机设置和访客验证的操作名。

## watchOperation() {#watch-operation}

从 `@rain-noyau/extension-contract/client` 导入。在产品页面[订阅读取操作](./product-entry.md#声明可订阅的读取操作)，桌面 App 与独立 Server 使用同一种调用方式。

```ts
function watchOperation<Result extends Json = Json>(
  module: string, operation: string, signal: AbortSignal, input?: Json
): AsyncGenerator<Result>
```

- `module` 是模块标识，`operation` 是模块列入 `observable` 的读取操作名。订阅与查询使用相同的访问权限。
- `signal` 来自 `AbortController`。调用 `abort()` 会中止等待并结束迭代。切换查询条件时，先停止旧订阅，再用新的控制器订阅。
- `input` 是操作列入 `observableInputs` 后可以接收的 JSON 参数，省略时为 `null`。参数会编码到请求 URL 中，请勿传入敏感信息。

用 `for await...of` 依次取得查询的 `data`。首次返回当前值，之后在模块有已提交的变化时重新读取。即使筛选后的结果恰好相同，也可能再次返回。每次都用完整结果更新页面。

网络中断、请求超时或收到 5xx 响应时自动重试，恢复后直接读取最新状态。客户端不会补发断线期间的每次变化。收到 4xx 响应时迭代抛出 [OperationError](#operation-error)，请核对参数或访问权限后再订阅。

[示例 · 同时订阅任务进度和推送状态](../examples/update-reminders.md#subscribe)

## OperationError {#operation-error}

从 `@rain-noyau/extension-contract/client` 导入。`callOperation()` 收到失败的 HTTP 响应或 `watchOperation()` 收到 4xx 响应时抛出此错误。

| 属性 | 类型 | 含义 |
| --- | --- | --- |
| `status` | `number` | HTTP 状态码，例如无效输入的 `400`、资料目录空间不足的 `507`。 |
| `message` | `string` | 响应中的错误文本，为空时使用 HTTP 状态文本。 |
| `rejected` | `boolean` | 是否收到明确拒绝。4xx 响应或带有框架拒绝标记的响应为 `true`。 |

普通 `operations` 操作被框架明确拒绝时，本次模型修改没有提交。`actions` 可能已完成前面的事务，需要按该操作的约定查询结果。`rejected` 为 `false` 或请求因网络问题抛错时，无法仅据此判断保存是否生效，应先读取业务结果，再决定下一步。

网络失败时，`fetch()` 可能直接抛出其他错误类型。

[示例 · 处理保存失败](../examples/save-data.md#区分保存失败和结果待确认)
