# 配置局域网访问

独立 Server 自动提供 `system` 内置模块。本机产品页可以查询和修改局域网设置、获取可分享的地址和生成临时 key。访客可以提交 key 完成验证。产品负责呈现相关界面。

## 访问模式

| 模式 | 本机入口 `127.0.0.1` | 局域网地址 |
| --- | --- | --- |
| 关闭共享（默认） | 可以使用产品和管理设置 | 无法访问；已打开的访客页面也无法继续读写 |
| 开启共享，需要 key（默认校验方式） | 可以使用产品和管理设置 | 验证后可使用产品 |
| 开启共享，关闭 key 校验 | 可以使用产品和管理设置 | 可直接使用产品 |

切换立即生效，端口保持不变。本机通过自己的局域网地址访问时，也按访客处理。

## 从本机开放访问

用 Server 打印的本机地址打开产品页，开启共享和临时 key 校验，再取得可分享的地址。局域网访客可以使用产品，管理操作只在本机入口开放。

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

## 让访客完成验证

访客在产品的验证页输入临时 key 后会收到持久 Cookie 和一份浏览器恢复凭据。查阅接口时，可以直接打开 [verifyAccess 模块操作](../api/system-access.md#verify-access)或 [POST /api/server/verify](../api/http/server-access.md#verify)。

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
