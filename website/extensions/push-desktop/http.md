# 桌面通知 HTTP 端点

使用 [Push HTTP 端点](../push/http.md)。请求方法为 `POST`，请求头使用 `Content-Type: application/json`。下表的路径均以 `/api/modules/push/` 开头。

| 操作 | JSON 正文 | 成功响应中的 `data` |
| --- | --- | --- |
| `configure` | `{"channel":"desktop","target":"local"}` | 保存后的配置，首次保存默认停用 |
| `setEnabled` | `{"channel":"desktop","enabled":true}` | 更新后的配置，传 `false` 可停用 |
| `channels` | `null` | 各渠道配置及当前运行端的可用性 |
| `testConnection` | `{"channel":"desktop"}` | `{ "available": true }` 或包含 `available: false` 和 `reason` 的对象 |
| `testSend` | `{"channel":"desktop","message":"试发通知"}` | 向已保存目标即时发送的记录 |
| `send` | `{"channel":"desktop","target":"local","message":"第 6 集已更新"}` | 含 `id` 和 `result` 的发送记录 |
| `list` | `{"channel":"desktop","target":"local"}` | 本机通知记录数组 |

[示例入口](./index.md)只允许桌面页面和独立 Server 的本机入口调用这些操作。未授权返回 HTTP 403。配置非 `local` 目标、在测试发送时替换目标或未配置就发送，返回 HTTP 400。

HTTP 200 表示请求已处理。已启用渠道在独立 Server 上发送时，`data.result.status` 为 `unavailable`，`data.result.reason` 说明需要桌面 App。[核对各类发送结果](./api.md#发送结果)
