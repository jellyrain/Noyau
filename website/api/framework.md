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

### 管理局域网访问

从本机产品页打开 `/_noyau/access` 可以切换共享、设置是否校验临时 key，以及生成 key。产品也可以从本机前台调用以下 HTTP 接口。POST 请求发送 `Content-Type: application/json`。

| 请求 | JSON 参数 | 成功时返回 |
| --- | --- | --- |
| `GET /api/server/access` | 无 | 当前设置 `{ lan: boolean, requireKey: boolean }` |
| `POST /api/server/access` | `{ lan: boolean, requireKey?: boolean }`。省略 `requireKey` 时沿用当前值。 | 已生效的设置，格式同上 |
| `POST /api/server/key` | `{}` | `{ key: string }`。雪花 key 是十进制字符串，请原样传递。 |
| `POST /api/server/verify` | 首次验证传 `{ key: string }`。同一浏览器恢复验证时传 `{ browserGrant: string }`。 | `{ verified: true, browserGrant: string }`，并设置当前浏览器的持久 Cookie |

前三个接口只接受通过 `127.0.0.1` 进入的请求。生成 key 还要求同时启用共享和校验。权限不足、验证失败或 key 已过期时返回 HTTP 403。默认设置是 `{ lan: false, requireKey: true }`。

内置验证页会在当前站点的浏览器存储中保留 `browserGrant`。Cookie 到期后，再次打开产品页会用它恢复验证。自定义验证页应将这项凭据留在当前浏览器，仅向访客分享临时 key。

产品若已保存用户的共享偏好，可在每次启动后从本机入口恢复。例如，下面的函数接收 `serve()` 的返回值和产品保存的设置。

```js
async function restoreAccess(server, settings) {
  const response = await fetch(server.url + '/api/server/access', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings),
  })
  if (!response.ok) throw new Error('恢复访问设置失败：' + response.status)
  return response.json()
}
```

Server 重启后会清空所有临时 key 和浏览器验证状态。恢复共享偏好后，访客仍需按本次设置完成验证。[用另一台设备打开最小笔记](../examples/notes.md#lan)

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
