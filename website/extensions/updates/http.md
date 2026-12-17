# Updates HTTP 端点

以下请求使用 `POST` 和 `Content-Type: application/json`，除桌面安装外，请求体均为 JSON `null`。接口不接受页面提供的更新地址、文件路径或摘要。

| 路径 | 作用 |
| --- | --- |
| `/api/modules/updates/check` | 从产品指定的更新源检查新版 |
| `/api/modules/updates/download` | 启动后台下载，返回当前进度 |
| `/api/modules/updates/status` | 读取检查或下载结果 |
| `/api/modules/updates/install` | 仅桌面页面，提交 `{"when":"now"}` 或 `{"when":"onExit"}` 安排安装 |

每个端点独立授权，未授权时返回 `403`。尚未选中版本或通过请求体指定文件时，下载返回 `400`。已受理的请求返回 `200` 和 `{ data, version }`。请检查 [data.status](./api.md#模块操作) 判断下载是否成功，外层版本号表示框架版本。

桌面安装请求成功时 `data` 只含 `when` 和产品 `version`。请求体带其他字段、安装时机无效、文件未就绪或重新校验失败都会返回 `400`。独立 Server 没有此操作，返回 `404`。[桌面安装条件](./desktop.md)

仅在 `status` 为 `ready` 且 `canUpdateInPlace` 为 `true` 时向部署者提供[停服更新](../../guide/server-package.md#online)。`manifest` 包含本机路径，查询应仅对可信入口授权。
