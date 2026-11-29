---
aside: false
---

# 前端模块调用

## callOperation() {#call-operation}

从 `@rain-noyau/extension-contract/client` 导入。在产品页面里调用一个模块操作。桌面 App 与独立 Server 共用产品模块的调用方式。独立 Server 还提供 `system` 内置模块。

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

参阅 [system 内置模块](./system-access.md) 查看本机设置和访客验证的操作名。
