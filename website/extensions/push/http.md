# Push HTTP 端点

注册 `push` 模块后，桌面页面与独立 Server 的产品页可使用以下请求。请求头使用 `Content-Type: application/json`，局域网访客须具备当前访问权限。

| 请求 | JSON 正文 | 成功响应中的 `data` |
| --- | --- | --- |
| `POST /api/modules/push/send` | `{"channel":"inbox","target":"值班组","message":"笔记导出完成"}` | 本次发送的 `PushRecord` |
| `POST /api/modules/push/list` | `null` | 当前资料目录中的 `PushRecord[]`，空目录返回 `[]` |

例如，发送被渠道接受后，响应含有框架的版本和已保存的记录。

```json
{
  "version": "0.1.0",
  "data": {
    "id": "push:delivery/44d89cb3-e57f-43a7-87a6-0d1b1cc18a32",
    "channel": "inbox",
    "target": "值班组",
    "result": { "status": "accepted", "receipt": "42" }
  }
}
```

收到 HTTP 200 后，检查 `result.status` 区分 `accepted`、`unavailable`、`failed` 和 `unconfirmed`。目标或消息类型错误、渠道未注册时返回 HTTP 400。客户端缺少回执时，可在原端或接管端调用 `list` 核对结果。[渠道回执语义](./api.md#pushchannel)
