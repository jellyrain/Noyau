# Credentials HTTP 端点

注册 `credentials` 后，页面和直接请求受相同的逐项授权限制。所有请求使用 `Content-Type: application/json`。成功时响应为 `{ "data": ..., "version": "..." }`，`data` 的字段见 [CredentialStatus](./api.md)。

| 请求 | JSON 正文类型 | 成功响应的 `data` |
| --- | --- | --- |
| `POST /api/modules/credentials/set` | `{ ref: string, value: string }` | 新增或替换后的状态 |
| `POST /api/modules/credentials/remove` | `{ ref: string }` | 撤销本机值后重新检查的状态 |
| `POST /api/modules/credentials/status` | `{ ref: string }` | 当前端可用性和来源，或不可用的原因 |
| `POST /api/modules/credentials/list` | `null` | 已登记引用的状态数组 |

缺少授权返回 HTTP 403。引用无效、设置空白值、没有可用的本机库却要求写入或删除时返回 HTTP 400。查询不可用的凭据返回 HTTP 200 和不可用原因。所有响应都省略凭据内容。请使用受保护的连接传递新增或替换的值。

要迁移凭据，用 `list` 展示已登记凭据的状态，只允许勾选 `exportable` 为 `true` 的条目。带凭据导出与恢复请分别调用 [Transfer 的专用导出和导入端点](../transfer/http.md#export-credentials)。

[安装与接入](./index.md) · [方法与模块操作](./api.md)
