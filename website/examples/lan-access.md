# 配置局域网访问

独立 Server 默认只允许本机访问。本页为[记事页](./notepad.md)的项目加一个验证页，让另一台设备输入临时 key 后打开产品。想先体验完整界面，可以运行[最小笔记](./features.md#lan)。

**设置页和验证页由产品提供。** Noyau 提供访问控制和验证接口，开启共享后，本机仍可随时关闭共享。

## 提供产品验证界面

开启 key 校验后，未验证访客需要一个输入 key 的页面。在产品根目录新建 `verification-ui/index.html`。

```html [verification-ui/index.html]
<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8">
    <title>访问验证</title>
  </head>
  <body>
    <form>
      <label>临时 key <input name="key" required autocomplete="off"></label>
      <button>验证</button>
    </form>
    <p role="status"></p>
    <script type="module">
      const form = document.querySelector('form')
      const button = document.querySelector('button')
      const status = document.querySelector('[role=status]')
      form.onsubmit = async event => {
        event.preventDefault()
        button.disabled = true
        try {
          const response = await fetch('/api/server/verify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key: new FormData(form).get('key') }),
          })
          if (!response.ok) throw new Error('验证失败，请检查 key 是否正确或已过期')
          const data = await response.json()
          localStorage.setItem('product.browserGrant', data.browserGrant)
          const entry = await fetch('/', { method: 'HEAD' })
          if (!entry.ok || entry.headers.has('noyau-verification-required')) {
            throw new Error('请允许此站点使用 Cookie 后重试')
          }
          location.reload()
        } catch (error) {
          status.textContent = error.message
          button.disabled = false
        }
      }
    </script>
  </body>
</html>
```

在 `product.cjs` 中加入 `verificationPage`。下面保留了记事页的 `notes` 模块。如果你还注册了其他模块，也请一并保留。

```js [product.cjs]
const { join } = require('node:path')

module.exports = {
  page: join(__dirname, 'ui'),
  verificationPage: join(__dirname, 'verification-ui'),
  modules: [require('./notes.cjs')],
}
```

`verificationPage` 必须是包含 `index.html` 的独立页面目录。使用构建工具时，将它指向验证前端的构建输出，并让资源 URL 从站点根开始。验证前端的资源响应带有 `noyau-verification-required: true`。

未验证访客只能取得验证前端的静态资源并调用验证接口。省略 `verificationPage` 时，受保护的请求返回 403，访客仍可通过验证 API 提交 key。

## 从本机开放访问

停止正在运行的应用。在产品根目录运行 `node server.cjs`，用终端打印的 `127.0.0.1` 地址打开产品页。在这个页面的浏览器控制台执行以下代码，开启共享、生成临时 key，并列出可分享的地址。

```js
async function post(path, input) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (!response.ok) throw new Error('请求失败，状态码为 ' + response.status)
  return response.json()
}
await post('/api/server/access', { lan: true, requireKey: true })
const urlsResponse = await fetch('/api/server/urls')
if (!urlsResponse.ok) throw new Error('读取地址失败，状态码为 ' + urlsResponse.status)
const urls = await urlsResponse.json()
const { key } = await post('/api/server/key', {})
console.log(urls, key)
```

## 让访客完成验证

1. 在另一台设备上打开控制台列出的一个可达地址。即使在本机打开局域网地址，也会看到「访问验证」页面。
2. 输入控制台打印的完整 key，点击「验证」。页面会刷新为产品主界面。
3. 测试完成后，回到原来的本机页面，在同一个控制台执行下面的命令。局域网访客应无法继续读写，本机页面仍可使用。

```js
await post('/api/server/access', { lan: false })
```

## 访问模式

| 模式 | 本机入口 `127.0.0.1` | 局域网地址 |
| --- | --- | --- |
| 关闭共享（默认） | 可以使用产品和管理设置 | 无法访问，已打开的访客页面也无法继续读写 |
| 开启共享，需要 key（默认校验方式） | 可以使用产品和管理设置 | 验证后可使用产品 |
| 开启共享，关闭 key 校验 | 可以使用产品和管理设置 | 可直接使用产品 |

切换立即生效，端口保持不变。本机通过自己的局域网地址访问时，也按访客处理。

## 临时 key 和浏览器授权

每个临时 key 独立有效五分钟，期间可以由多台设备重复验证。验证成功后，浏览器通过 Cookie 保持授权，key 过期不影响已经验证的浏览器。

验证响应还包含 `browserGrant`。上面的页面将它保存在当前站点的浏览器存储中，产品可在 Cookie 过期后用 `{ browserGrant }` 调用同一验证接口恢复授权。分享给访客的是临时 key，恢复凭据留在对应浏览器中。接口格式见 [POST /api/server/verify](../api/http/server-access.md#verify)。

| 操作 | 临时 key | 已验证浏览器 |
| --- | --- | --- |
| key 超过五分钟 | 该 key 失效 | 继续保留授权 |
| 关闭共享或 key 校验 | 所有已签发的 key 失效 | 同次运行中重新启用后仍保留授权 |
| 重启 Server | 全部清空 | 全部清空，需要重新验证 |

## 接入自己的设置页

独立 Server 自动提供 `system` 内置模块。在使用构建工具的本机设置页中，可以用 [callOperation()](../api/client.md#call-operation) 调用同一套能力。

```js
import { callOperation } from '@rain-noyau/extension-contract/client'

await callOperation('system', 'setAccess', { lan: true, requireKey: true })
const { data: urls } = await callOperation('system', 'getAccessUrls')
const { data: { key } } = await callOperation('system', 'issueKey')
console.log(urls, key)
```

Server 每次启动都恢复默认设置。如果产品保存了共享偏好，可以在每次启动后使用 `serve()` 返回的本机地址恢复设置。

```js
async function restoreAccess(server, settings) {
  const response = await fetch(server.url + '/api/server/access', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings),
  })
  if (!response.ok) throw new Error('恢复访问设置失败，状态码为 ' + response.status)
  return response.json()
}
```

验证页也可以调用 [verifyAccess](../api/system-access.md#verify-access)。[system 模块操作](../api/system-access.md)和[局域网 HTTP 端点](../api/http/server-access.md)分别列出了两种调用方式的参数和返回值。
