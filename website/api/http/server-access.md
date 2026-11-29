# 局域网 HTTP 端点

这些端点由独立 Server 提供。成功响应的正文直接包含结果。所有 POST 请求使用 `Content-Type: application/json`，正文大小上限为 1 KiB。类型不符时返回 415，超限时返回 413。[通过 system 模块调用](../system-access.md)

## GET /api/server/access {#get-access}

从本机入口读取设置，无需请求正文。成功时返回两个布尔值，局域网访客调用返回 403。首次启动的响应如下。

```json
{ "lan": false, "requireKey": true }
```

## POST /api/server/access {#set-access}

从本机入口更新设置。请求正文必须包含布尔值 `lan`，可选的 `requireKey` 也是布尔值，省略时沿用现值。响应正文包含已生效的两个开关。字段无效返回 400，局域网访客调用返回 403。

```json
{ "lan": true, "requireKey": true }
```

## GET /api/server/urls {#urls}

从本机入口读取可分享的地址，无需请求正文。响应为包含端口的 URL 字符串数组。关闭共享时返回 `[]`，局域网访客调用返回 403。

## POST /api/server/key {#key}

从本机入口发送 `{}` 生成临时 key。响应为 `{ key: string }`，key 自签发起有效五分钟。未开启共享和校验，或请求来自局域网入口时，返回 403。

## POST /api/server/verify {#verify}

访客发送 `{ key: string }` 完成首次验证，或发送 `{ browserGrant: string }` 恢复同一浏览器的授权。成功响应为 `{ verified: true, browserGrant: string }`，并通过 `Set-Cookie` 设置持久 Cookie。凭据无效、共享关闭或校验关闭时返回 403。
