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

例如，若产品注册了 `app` 模块的 `info` 操作，页面就可以调用它来读取应用名称。[查看对应的模块定义](../guide/product-entry.md)

```js
import { callOperation } from '@rain-noyau/extension-contract/client'

const { data } = await callOperation('app', 'info')
console.log(data.name)
```

调用[管理操作](./product-entry.md#management-access)时，宿主根据产品入口指定的范围决定是否允许当前页面访问。被拒绝时，`callOperation()` 抛出 `status` 为 `403`、`rejected` 为 `true` 的 `OperationError`。

参阅 [system 内置模块](./system-access.md) 查看本机设置和访客验证的操作名。

## OperationError {#operation-error}

从 `@rain-noyau/extension-contract/client` 导入。`callOperation()` 收到失败的 HTTP 响应时抛出此错误。

| 属性 | 类型 | 含义 |
| --- | --- | --- |
| `status` | `number` | HTTP 状态码，例如无效输入的 `400`、资料目录空间不足的 `507`。 |
| `message` | `string` | 响应中的错误文本，为空时使用 HTTP 状态文本。 |
| `rejected` | `boolean` | 是否收到明确拒绝。4xx 响应或带有框架拒绝标记的响应为 `true`。 |

普通 `operations` 操作被框架明确拒绝时，本次模型修改没有提交。`actions` 可能已完成前面的事务，需要按该操作的约定查询结果。`rejected` 为 `false` 或请求因网络问题抛错时，无法仅据此判断保存是否生效，应先读取业务结果，再决定下一步。

```js
import { callOperation, OperationError } from '@rain-noyau/extension-contract/client'

try {
  await callOperation('notes', 'save', { body: '今天的记录' })
  console.log('已保存')
} catch (error) {
  if (error instanceof OperationError && error.rejected) {
    console.error('保存被拒绝，' + error.message)
  } else {
    console.error('保存结果待确认，请重新读取笔记核对')
  }
}
```

上例使用[保存与读取资料](../guide/save-data.md)中的模块。网络失败时，`fetch()` 可能直接抛出其他错误类型。
