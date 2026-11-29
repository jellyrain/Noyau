# 局域网访问

独立 Server 自动提供 `system` 内置模块。本机产品页可以查询和修改局域网设置、获取可分享的地址和生成临时 key。访客可以提交 key 完成验证。产品负责呈现相关界面。

## 访问模式

| 模式 | 本机入口 `127.0.0.1` | 局域网地址 |
| --- | --- | --- |
| 关闭共享（默认） | 可以使用产品和管理设置 | 无法访问；已打开的访客页面也无法继续读写 |
| 开启共享，需要 key（默认校验方式） | 可以使用产品和管理设置 | 验证后可使用产品 |
| 开启共享，关闭 key 校验 | 可以使用产品和管理设置 | 可直接使用产品 |

切换立即生效，端口保持不变。本机通过自己的局域网地址访问时，也按访客处理。

## 本机管理

在本机产品页调用 `callOperation('system', 操作名, 参数)`，从返回值的 `data` 字段读取操作结果。直接使用 HTTP API 时，响应正文就是表中的结果。POST 请求使用 `Content-Type: application/json`。

| 操作名 | HTTP API | 参数 | 结果 |
| --- | --- | --- | --- |
| `getAccess` | `GET /api/server/access` | 无 | `{ lan: boolean, requireKey: boolean }`，默认值为 `{ lan: false, requireKey: true }` |
| `setAccess` | `POST /api/server/access` | `{ lan: boolean, requireKey?: boolean }`，省略 `requireKey` 时沿用当前值 | 已生效的两个开关，格式同上 |
| `getAccessUrls` | `GET /api/server/urls` | 无 | `string[]`，开启共享后返回含端口的地址列表，关闭时返回空数组 |
| `issueKey` | `POST /api/server/key` | 模块调用可省略，HTTP 传 `{}` | `{ key: string }`，按原样传递十进制字符串 |

以上操作仅接受本机入口，已验证的局域网访客调用也会收到 403。签发 key 要求同时开启共享和校验。无效的开关值返回 400。

```js
import { callOperation } from '@rain-noyau/extension-contract/client'

await callOperation('system', 'setAccess', { lan: true, requireKey: true })
const { data: urls } = await callOperation('system', 'getAccessUrls')
const { data: { key } } = await callOperation('system', 'issueKey')
console.log(urls, key)
```

如果产品保存了共享偏好，可以在每次启动后使用 `serve()` 返回的本机地址恢复设置。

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

## 访客验证

| 操作名 | HTTP API | 参数 | 结果 |
| --- | --- | --- | --- |
| `verifyAccess` | `POST /api/server/verify` | 首次传 `{ key: string }`，同一浏览器恢复授权时传 `{ browserGrant: string }` | `{ verified: true, browserGrant: string }`，并设置持久 Cookie |

每个临时 key 独立有效五分钟，期间可以重复验证。验证成功后，浏览器可以在 key 过期后继续访问。产品可将 `browserGrant` 保存在当前站点的浏览器存储中，在 Cookie 过期后用它恢复验证。向访客分享临时 key，恢复凭据留在当前浏览器。验证失败返回 403。

关闭共享或校验会作废所有已签发的临时 key。同次运行中重新启用后，已验证的浏览器保留授权。Server 重启会清空临时 key 和浏览器授权，并恢复默认开关。

## 提供产品验证界面

在产品入口的 `verificationPage` 中指定包含 `index.html` 的独立构建目录。在该目录内放置验证所用的脚本和样式，构建资源使用从站点根开始的 URL。访客通过验证前，Server 从这个目录提供静态资源；产品主界面和业务操作仍受保护。省略该目录时，受保护的请求返回 403，访客仍可通过验证 API 提交 key。

```js
import { callOperation } from '@rain-noyau/extension-contract/client'

export async function verifyKey(key) {
  const { data } = await callOperation('system', 'verifyAccess', { key })
  localStorage.setItem('product.browserGrant', data.browserGrant)
  const entry = await fetch('/', { method: 'HEAD' })
  if (!entry.ok || entry.headers.has('noyau-verification-required')) {
    throw new Error('请允许此站点使用 Cookie 后重试')
  }
  location.reload()
}
```

验证前端的资源响应带有 `noyau-verification-required: true`。浏览器接受 Cookie 后，刷新原地址即可加载产品主界面。[最小笔记示例](../examples/notes.md#lan)
