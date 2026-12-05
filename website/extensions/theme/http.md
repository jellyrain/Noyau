# Theme HTTP 端点

在产品入口注册 `theme` 后，两端都提供以下端点。独立 Server 的局域网访客须具备当前访问权限。

| 请求 | 参数 | 成功响应 |
| --- | --- | --- |
| `POST /api/modules/theme/current` | JSON 正文 `null` | `{ "data": "light", "version": "0.5.0" }` |
| `POST /api/modules/theme/select` | 已注册标识的 JSON 字符串，如 `"dark"` | `{ "data": "dark", "version": "0.5.0" }` |
| `GET /api/modules/theme/current` | 可选查询参数 `since` | 当前标识、框架版本和订阅用的 `revision`，或 HTTP 204 |

POST 请求使用 `Content-Type: application/json`。选择未注册的标识返回 HTTP 400，保留已有选择。成功回执确认本次选择已保存。

从 GET 响应取得 `revision`，下次将它传给 `since`。主题记录提交或整份资料目录被替换后，请求返回当前标识和新的 `revision`。例如首次明确保存默认主题后，标识与先前相同。标记仍有效且本轮等待结束时返回 HTTP 204，可从同一标记继续等待。连接恢复时省略 `since` 重新读取。页面可以用 `watchTheme()` 管理整个订阅过程。[主题方法与操作](./api.md)
