# 局域网访问

独立 Server 每次启动都只允许本机访问。要让手机或其他设备使用同一份资料，在本机入口开启 `lan`，取得分享地址。默认还需要临时 key。

## 访问设置

| 需求 | system 操作 | HTTP 端点 |
| --- | --- | --- |
| 查看开关 | [getAccess](../api/system-access.md#get-access) | [GET /api/server/access](../api/http/server-access.md#get-access) |
| 修改 `lan` 和 `requireKey` | [setAccess](../api/system-access.md#set-access) | [POST /api/server/access](../api/http/server-access.md#set-access) |
| 获取分享地址 | [getAccessUrls](../api/system-access.md#get-access-urls) | [GET /api/server/urls](../api/http/server-access.md#urls) |
| 签发临时 key | [issueKey](../api/system-access.md#issue-key) | [POST /api/server/key](../api/http/server-access.md#key) |
| 验证或恢复浏览器授权 | [verifyAccess](../api/system-access.md#verify-access) | [POST /api/server/verify](../api/http/server-access.md#verify) |

前四项仅限本机入口。`lan` 默认 `false`，`requireKey` 默认 `true`，修改时省略后者会沿用当前值。切换立即生效，端口不变。关闭校验后，能访问该地址的设备可直接进入产品，仍受[操作权限](./management.md)限制。

## 验证页 {#提供产品验证界面}

设置页和验证页由产品提供。Noyau 提供访问控制和验证接口。

`ProductEntry.verificationPage` 指向包含 `index.html` 的独立构建目录，资源 URL 从站点根开始。验证前只提供该目录中的资源和验证接口，资源响应带 `noyau-verification-required: true`。省略验证页时，受保护的请求返回 403，仍可通过验证接口提交 key。

## 临时 key 和浏览器授权

临时 key 是有效期五分钟的字符串，可供多台设备重复验证。验证成功后，浏览器用 Cookie 保持授权。返回的 `browserGrant` 仅供同一浏览器恢复授权，请勿当作临时 key 分享。

| 操作 | 临时 key | 已验证浏览器 |
| --- | --- | --- |
| key 超过五分钟 | 该 key 失效 | 继续保留授权 |
| 关闭共享或 key 校验 | 所有已签发的 key 失效 | 同次运行中重新启用后仍保留授权 |
| 重启 Server | 全部清空 | 全部清空，需要重新验证 |

[示例 · 提供验证页并让另一台设备访问](../examples/lan-access.md)
