# 产品入口与双端 API

## ProductEntry {#product-entry}

从 `@rain-noyau/extension-contract` 导入此类型。桌面 App 和独立 Server 接收相同结构的产品入口。

```ts
interface ProductEntry {
  page: string
  modules: readonly ProductModule[]
  maxDraftBytes?: number
}
```

| 字段 | 用途 |
| --- | --- |
| `page` | 包含 `index.html` 的前端构建目录。两端都从这里加载页面。 |
| `modules` | 要注册的业务模块列表。每个模块使用唯一的 `id`，页面用这个标识调用它的操作。 |
| `maxDraftBytes` | 单次模块请求正文的字节数上限，须为正的安全整数。默认值为 1,048,576（1 MiB），超限请求返回 HTTP 413。 |

[接入页面与业务模块](../guide/product-entry.md)

## runDesktop() {#run-desktop}

从 `@rain-noyau/desktop` 导入。在 Electron 主进程的入口调用它，框架会注册页面协议、等待应用就绪并打开主窗口。

```ts
function runDesktop(product: ProductEntry, directory: string): Promise<BrowserWindow>
```

- `product` 指定要加载的页面和业务模块。
- `directory` 指定资料目录。目录尚未创建时，框架会创建它。
- 页面加载后，Promise 返回 Electron 的 `BrowserWindow`。资料目录已由其他实例占用时，桌面端显示提示，Promise 拒绝。

## serve() {#serve}

从 `@rain-noyau/server` 导入。在 Node.js 中启动独立 Server，供本机浏览器访问。

```ts
function serve(product: ProductEntry, directory: string, port?: number): Promise<{
  url: string
  close: () => Promise<void>
}>
```

- `product` 和 `directory` 与 `runDesktop()` 含义相同。
- `port` 默认是 `3210`。传入 `0` 让系统分配可用端口。
- 启动后，从 `url` 读取实际的 `127.0.0.1` 访问地址。调用并等待 `close()` 后，其他实例就可以接管资料目录。

## callOperation() {#call-operation}

从 `@rain-noyau/extension-contract/client` 导入。在产品页面里调用一个已注册的模块操作，两端使用相同的调用方式。

```ts
function callOperation<Result extends Json = Json>(
  module: string, operation: string, input?: Json
): Promise<{ data: Result; version: string }>
```

- `module` 是模块的 `id`，`operation` 是该模块注册的操作名。
- `input` 是传给操作的 JSON 值，省略时为 `null`。
- `data` 是业务操作的结果，`version` 是框架版本。收到失败的 HTTP 响应时，客户端抛出 `OperationError`，可从 `status` 读取状态码。

例如，若产品注册了 `app` 模块的 `info` 操作，页面就可以调用它来读取应用名称。[查看对应的模块定义](../guide/product-entry.md)

```js
import { callOperation } from '@rain-noyau/extension-contract/client'

const { data } = await callOperation('app', 'info')
console.log(data.name)
```
