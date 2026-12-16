# Push HTTP 端点

注册 `push` 模块后，桌面页面与独立 Server 的产品页可使用以下请求。请求头使用 `Content-Type: application/json`，局域网访客须具备当前访问权限。

| 请求 | JSON 正文 | 成功响应中的 `data` |
| --- | --- | --- |
| `POST /api/modules/push/send` | `{"channel":"inbox","target":"值班组","message":"笔记导出完成"}` | 本次发送的 `PushRecord` |
| `POST /api/modules/push/list` | `null` | 当前资料目录中的 `PushRecord[]`，空目录返回 `[]` |
| `POST /api/modules/push/clearHistory` | `null` | [已清理的记录数](./api.md#clear-history)。默认不向页面开放，未获授权返回 HTTP 403。 |

[可靠推送登记](./api.md#register-push)在业务保存操作的事务中执行，没有独立的登记端点。页面调用产品自定义的业务保存端点。遇到推送去重键冲突时，业务保存返回 HTTP 400，本次变更全部撤销。通过 `list` 核对可靠推送的 `dedupKey`、目标、尝试次数 `attempts` 和结果。首次登记时 `attempts` 为 `0`。状态 `pending` 表示等待发送或重试，`unconfirmed` 表示发送结果待确认，`skipped` 表示已跳过。查看 `result.reason` 了解原因。查询不会触发投递。[可靠推送的重试条件](./api.md#retry)

例如，发送被渠道接受后，响应含有框架的版本和已保存的记录。

```json
{
  "version": "0.6.0",
  "data": {
    "id": "push:delivery/44d89cb3-e57f-43a7-87a6-0d1b1cc18a32",
    "channel": "inbox",
    "target": "值班组",
    "result": { "status": "accepted", "receipt": "42" }
  }
}
```

收到 HTTP 200 后，检查 `result.status` 区分 `accepted`、`unavailable`、`failed` 和 `unconfirmed`。目标或消息类型错误、渠道未注册时返回 HTTP 400。客户端缺少回执时，可在原端或接管端调用 `list` 核对结果。[渠道回执语义](./api.md#pushchannel)
