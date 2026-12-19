# 自定义设置 HTTP 端点

注册 `settings` 后，两端均接受 `Content-Type: application/json` 的 POST 请求。

| 请求 | JSON 正文示例 | 成功时的 `data` |
| --- | --- | --- |
| `POST /api/modules/settings/get` | `{"key":"sort"}` | 已保存的排序，未保存时为声明的默认值 |
| `POST /api/modules/settings/set` | `{"key":"sort","value":"title"}` | `"title"` |

成功响应为 `{ data: string | number | boolean, version: string }`。`version` 是框架版本。失败时查看响应正文中的原因。

- HTTP 400 表示键未声明、类型不符或校验失败。写入被拒绝时原值不变。
- HTTP 403 表示当前入口没有调用该操作的权限。请检查 `managementAccess.settings.get` 或 `managementAccess.settings.set`，默认仅供后台调用。
- HTTP 404 表示产品未注册该模块或操作名错误。

[API 参考](./api.md) · [示例 · 换端后沿用列表排序](../../examples/extensions/settings.md)
