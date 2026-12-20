# 自定义设置 HTTP 端点

注册 `settings` 后，两端均接受 `Content-Type: application/json` 的 POST 请求。

| 请求 | JSON 正文示例 | 成功时的 `data` |
| --- | --- | --- |
| `POST /api/modules/settings/get` | `{"key":"sort"}` | 已保存的排序，未保存时为声明的默认值 |
| `POST /api/modules/settings/set` | `{"key":"sort","value":"title"}` | `"title"` |
| `POST /api/modules/settings/get` | `{"key":"proxy"}` | 当前机器上的代理，未保存时为声明的默认值 |
| `POST /api/modules/settings/resetData` | `null` | 当前资料目录中清除的设置数量 |
| `POST /api/modules/settings/resetLocal` | `null` | 清除的两端共用本机设置数量 |
| `POST /api/modules/settings/resetDesktop` | `null` | 清除的桌面设置数量，仅桌面 App 可用 |
| `POST /api/modules/settings/resetServer` | `null` | 清除的独立 Server 设置数量，仅独立 Server 可用 |

成功响应为 `{ data: string | number | boolean, version: string }`。`version` 是框架版本。失败时查看响应正文中的原因。

- HTTP 400 表示键未声明、类型不符、迁移或校验失败、版本较新、设置不适用于当前运行端，或本机目录不可用。操作被拒绝时原值不变。
- HTTP 403 表示当前入口没有调用该操作的权限。请检查 `managementAccess.settings` 下对应的操作名。六个操作分别授权，默认仅供后台调用。
- HTTP 404 表示产品未注册该模块或操作名错误。

四种范围共用 `get` 和 `set`，由声明决定归属。读取时会[迁移旧值](./api.md#migration)。重置由操作名指定范围，正文传 JSON 的 `null`。即使已获授权，桌面 App 仍不能访问 `server` 设置，独立 Server 也不能访问 `desktop` 设置。

[API 参考](./api.md) · [示例 · 换端后沿用列表排序](../../examples/extensions/settings.md)
