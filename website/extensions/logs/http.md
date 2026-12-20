# 本机日志 HTTP 端点

注册 `logs` 后，以 `Content-Type: application/json` 发送 POST 请求。两个操作默认均拒绝页面请求，在 `managementAccess.logs` 下分别授权。授权查询会允许读取该目录中的全部保留日志。

| 请求 | JSON 正文示例 | 成功时的 `data` |
| --- | --- | --- |
| `POST /api/modules/logs/write` | `{"module":"scan","level":"warn","message":"检查超时"}` | `null` |
| `POST /api/modules/logs/list` | `{"module":"scan","level":"warn"}` | 按写入顺序排列的记录数组 |

查询可以只传模块、只传级别，或传 `null` 查看全部保留记录。下面的示例响应包含一条警告和框架版本 `version`。

```json
{
  "data": [
    { "time": 1789558800000, "module": "scan", "level": "warn", "message": "检查超时" }
  ],
  "version": "0.1.0"
}
```

- HTTP 400 表示参数、目录、文件或脱敏配置有误，或单条记录过大。按响应正文提示核对后再试。
- HTTP 403 表示当前入口无权调用。核对 `managementAccess.logs.list` 或 `managementAccess.logs.write`。
- HTTP 404 表示未注册日志模块或操作名错误。

[API 参考](./api.md) · [示例 · 按模块排查本机警告](../../examples/extensions/logs.md)
