# 在两端使用同一份凭据

为通知渠道保留一个稳定的凭据引用 `bot`。用户只在添加或更换凭据时输入内容。接管资料后，产品用引用从本机凭据库或外部来源取值，页面只显示是否可用。

## 准备示例

沿用[快速上手](../../guide/quick-start.md)里的 `server.cjs` 和 `desktop.cjs`。在项目根目录安装与宿主版本一致的扩展包。

```sh
pnpm add --save-exact @rain-noyau/credentials @rain-noyau/push
```

在项目根目录创建 `receiver.cjs`，运行 `node receiver.cjs`。这个本机服务仅供演示，只接受两个测试值，终端会打印收到消息时使用的授权版本。

```js [receiver.cjs]
const { createServer } = require('node:http')

createServer((request, response) => {
  const header = request.headers.authorization
  const version = header === 'Bearer demo1' ? 1 : header === 'Bearer demo2' ? 2 : 0
  if (version) console.log('已收到提醒，授权版本', version)
  request.resume()
  response.writeHead(version ? 204 : 403).end()
}).listen(45210, '127.0.0.1')
```

另开终端，在项目根目录运行一次下面的命令，为示例生成 32 字节随机密钥。`wx` 可防止重复执行覆盖已有密钥。

```sh
node -e "const {join}=require('node:path');require('node:fs').writeFileSync(join(require('node:os').homedir(),'.noyau-demo.key'),require('node:crypto').randomBytes(32),{flag:'wx',mode:0o600})"
```

示例只使用模拟凭据。正式产品请从系统密钥库或受访问控制的密钥服务取得密钥，限制凭据库目录的访问权限。为不同产品和资料分别分配库和密钥。将二者都放在产品资料、页面和发布目录之外，避免打包或备份时带走。

## 注册凭据和推送渠道

将以下代码写入 `product.cjs`。两端使用同一个系统账号时可以从相同位置取得密钥。示例只向桌面 App 和独立 Server 本机入口开放设置、撤销和查询状态。

```js [product.cjs]
const { join } = require('node:path')
const { homedir } = require('node:os')
const { readFile } = require('node:fs/promises')
const { createCredentialsModule } = require('@rain-noyau/credentials')
const { createPushModule } = require('@rain-noyau/push')

const credentials = createCredentialsModule({
  local: {
    directory: join(homedir(), '.noyau-demo-vault'),
    key: () => readFile(join(homedir(), '.noyau-demo.key')),
  },
})

const channel = {
  id: 'example',
  availability() {
    return credentials.status('bot')
  },
  async send({ message }, signal) {
    const result = await credentials.resolve('bot')
    if (!result.available) return { status: 'failed', reason: result.reason }
    if (/[^\x21-\x7e]/.test(result.value)) return { status: 'failed', reason: '凭据格式无效' }
    try {
      const response = await fetch('http://127.0.0.1:45210', {
        method: 'POST', signal, body: message, redirect: 'error',
        headers: { authorization: 'Bearer ' + result.value },
      })
      if (response.status === 204) return { status: 'accepted', receipt: 'HTTP 204' }
      if (response.status === 403) return { status: 'failed', reason: '请检查授权' }
    } catch {}
    return { status: 'unconfirmed', reason: '未取得渠道回执' }
  },
}

module.exports = {
  page: join(__dirname, 'ui'),
  modules: [credentials, createPushModule([channel])],
  managementAccess: { credentials: { set: 'local', remove: 'local', status: 'local' } },
}
```

固定服务地址，只把凭据交给受信任的服务。将渠道异常、响应和回执转换为可以公开的内容再返回。原始错误可能包含请求头，直接返回会把凭据写入发送记录。

## 在页面更换凭据

用下面的内容替换 `ui/index.html`。发送后立即清空输入框，再从状态判断本机能否使用该引用。

```html [ui/index.html]
<!doctype html>
<meta charset="utf-8">
<label>新凭据 <input type="password" autocomplete="off"></label>
<button id="save">保存</button>
<button id="revoke">撤销</button>
<button id="send">发送提醒</button>
<output></output>
<script>
  const field = document.querySelector('input')
  async function show(path, input) {
    const output = document.querySelector('output')
    try {
      const response = await fetch('/api/modules/' + path, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(input),
      })
      if (!response.ok) {
        output.textContent = '请求失败 ' + response.status
        return
      }
      const { data } = await response.json()
      output.textContent = JSON.stringify(data.result ?? data)
    } catch {
      output.textContent = '结果待确认，请重新查询'
    }
  }
  document.querySelector('#save').onclick = () => {
    show('credentials/set', { ref: 'bot', value: field.value })
    field.value = ''
  }
  document.querySelector('#revoke').onclick = () => show('credentials/remove', { ref: 'bot' })
  document.querySelector('#send').onclick = () => show('push/send', {
    channel: 'example', target: '值班组', message: '有更新',
  })
  show('credentials/status', { ref: 'bot' })
</script>
```

1. 在项目根目录运行 `node server.cjs`，打开终端打印的地址。首次打开时提示重新授权。输入 `demo1` 并保存，页面应显示 `"available":true`。发送提醒，接收端应打印「授权版本 1」。
2. 按 `Ctrl+C` 停止 Server，运行 `pnpm exec electron desktop.cjs`。直接发送提醒，接收端仍打印「授权版本 1」。将凭据替换为 `demo2` 再发送，接收端改为打印「授权版本 2」。
3. 点击「撤销」再发送。页面显示 `unavailable` 和重新授权提示，接收端没有新消息。撤销仅删除本机保存的值。如需令服务端签发的凭据失效，还要到对应服务撤销授权。

## 换到没有本机凭据库的环境

只复制已关闭的 `data` 目录并使用另一套空凭据库时，原引用仍在，发送提示重新授权。也可以由产品向外部来源请求当前值。在示例的项目根目录创建只含测试值 `demo2` 的 `demo-token.txt`，将 `product.cjs` 里的凭据模块声明替换为以下内容，再启动 Server。发送提醒时应看到「授权版本 2」。

```js
const credentials = createCredentialsModule({
  async external(ref) {
    if (ref === 'bot') return (await readFile(join(__dirname, 'demo-token.txt'), 'utf8')).trim()
  },
})
```

此时页面显示 `"source":"external"`。请到相应来源替换或撤销外部凭据。正式部署时按引用明确选择允许访问的条目，避免把请求提供的引用直接当作路径或密钥服务的查询条件。

[方法与模块操作](./api.md) · [HTTP 端点](./http.md)
