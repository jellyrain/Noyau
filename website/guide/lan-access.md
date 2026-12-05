# 配置局域网访问

独立 Server 默认只允许本机访问。需要让同一局域网中的其他设备打开产品时，可以在运行中开启共享，再把访问地址和临时 key 分享给访客。

本页沿用[快速上手](./quick-start.md)中的 `server.cjs`。访问设置由 Noyau 提供，设置页和访客验证页由产品编写。你可以先在浏览器控制台体验接口，再把这些操作接入自己的界面。

## 访问模式

| 模式 | 本机入口 `127.0.0.1` | 局域网地址 |
| --- | --- | --- |
| 关闭共享（默认） | 可以使用产品和管理设置 | 无法访问；已打开的访客页面也无法继续读写 |
| 开启共享，需要 key（默认校验方式） | 可以使用产品和管理设置 | 验证后可使用产品 |
| 开启共享，关闭 key 校验 | 可以使用产品和管理设置 | 可直接使用产品 |

切换立即生效，端口保持不变。本机通过自己的局域网地址访问时，也按访客处理。

## 从本机开启共享

在产品根目录运行 `node server.cjs`，用终端打印的 `127.0.0.1` 地址打开产品页。在这个页面的浏览器控制台执行以下代码，开启共享、生成临时 key，并列出可分享的地址。

```js
async function post(path, input) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (!response.ok) throw new Error('请求失败：' + response.status)
  return response.json()
}
await post('/api/server/access', { lan: true, requireKey: true })
const urlsResponse = await fetch('/api/server/urls')
if (!urlsResponse.ok) throw new Error('读取地址失败：' + urlsResponse.status)
const urls = await urlsResponse.json()
const { key } = await post('/api/server/key', {})
console.log(urls, key)
```

在另一台设备中使用列出的可达地址。通过局域网地址打开的页面按访客处理，不能修改共享设置。

如果想先体验完整界面，可以运行[最小笔记的局域网示例](../examples/notes.md#lan)。

## 提供访客验证页

开启 key 校验后，未验证访客需要一个输入 key 的页面。在产品根目录新建 `verification-ui/index.html`：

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

然后在 `product.cjs` 中加入 `verificationPage`，保留原有的 `page` 和 `modules`：

```js
verificationPage: join(__dirname, 'verification-ui'),
```

重启 Server，从本机重新开启共享并生成新 key。访客打开局域网地址后应看到「访问验证」。输入刚生成的整串 key，验证成功后页面会刷新为产品主界面。

`verificationPage` 必须是包含 `index.html` 的独立页面目录。使用构建工具时，将它指向验证前端的构建输出，并让资源 URL 从站点根开始。验证前端的资源响应带有 `noyau-verification-required: true`。

未验证访客只能取得验证前端的静态资源并调用验证接口。省略 `verificationPage` 时，受保护的请求返回 403，访客仍可通过验证 API 提交 key。

## 临时 key 和浏览器授权

每个临时 key 独立有效五分钟，期间可以由多台设备重复验证。验证成功后，浏览器通过 Cookie 保持授权，key 过期不影响已经验证的浏览器。

验证响应还包含 `browserGrant`。上面的页面将它保存在当前站点的浏览器存储中，产品可在 Cookie 过期后用 `{ browserGrant }` 调用同一验证接口恢复授权。分享给访客的是临时 key，恢复凭据留在对应浏览器中。接口格式见 [POST /api/server/verify](../api/http/server-access.md#verify)。

| 操作 | 临时 key | 已验证浏览器 |
| --- | --- | --- |
| key 超过五分钟 | 该 key 失效 | 继续保留授权 |
| 关闭共享或 key 校验 | 所有已签发的 key 失效 | 同次运行中重新启用后仍保留授权 |
| 重启 Server | 全部清空 | 全部清空，需要重新验证 |

Server 每次启动都恢复为仅本机访问、启用 key 校验。产品若保存了共享偏好，可以在启动后从 `serve()` 返回的本机地址请求恢复设置。

## 接入自己的设置页

上面的请求使用独立 Server 的 HTTP 端点。使用构建工具的产品页面也可以通过 `callOperation('system', …)` 调用同一套能力，无需在产品入口注册 `system`。操作名、输入和返回值见 [system 模块操作](../api/system-access.md)。
