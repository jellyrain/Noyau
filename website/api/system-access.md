# system 模块操作

在独立 Server 的产品页面中，通过 `@rain-noyau/extension-contract/client` 导出的 `callOperation()` 调用 `system`。成功时返回 `{ data, version }`。调用失败会抛出 `OperationError`，其 `status` 是 HTTP 状态码。

除访客验证外，这些操作都需要从本机入口调用。通过局域网地址调用管理操作会收到 403。[配置局域网访问](../guide/lan-access.md) · [直接使用 HTTP 端点](./http/server-access.md)

## getAccess {#get-access}

读取当前访问设置，无需传参。默认的 `data` 是 `{ lan: false, requireKey: true }`。

```js
import { callOperation } from '@rain-noyau/extension-contract/client'

const { data: settings } = await callOperation('system', 'getAccess')
```

## setAccess {#set-access}

传入 `{ lan: boolean, requireKey?: boolean }`。省略 `requireKey` 时沿用当前值。操作完成后，`data` 包含已生效的两个开关。开关类型错误时返回 400。

```js
const { data: settings } = await callOperation('system', 'setAccess', {
  lan: true,
  requireKey: true,
})
```

## getAccessUrls {#get-access-urls}

无需传参。`data` 是可分享的局域网地址列表，类型为 `string[]`。关闭共享时返回空数组。

```js
const { data: urls } = await callOperation('system', 'getAccessUrls')
```

## issueKey {#issue-key}

开启共享和校验后调用，无需传参。`data.key` 是五分钟内有效的十进制字符串，分享时应保留原文。共享或校验关闭时返回 403。

```js
const { data: { key } } = await callOperation('system', 'issueKey')
```

## verifyAccess {#verify-access}

访客首次验证传入 `{ key: string }`，恢复同一浏览器的授权时传入 `{ browserGrant: string }`。成功时设置 Cookie，`data` 为 `{ verified: true, browserGrant: string }`。凭据无效时返回 403。

```js
const { data } = await callOperation('system', 'verifyAccess', { key })
localStorage.setItem('product.browserGrant', data.browserGrant)
```
