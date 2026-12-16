# Updates HTTP 端点

以下请求使用 `POST` 和 `Content-Type: application/json`，请求体均为 JSON `null`。接口不接受页面提供的更新地址、文件路径或摘要。

| 路径 | 作用 |
| --- | --- |
| `/api/modules/updates/check` | 从产品指定的更新源检查新版 |
| `/api/modules/updates/download` | 启动后台下载，返回当前进度 |
| `/api/modules/updates/status` | 读取检查或下载结果 |

每个端点独立授权，未授权时返回 `403`。尚未选中版本或通过请求体指定文件时，下载返回 `400`。已受理的请求返回 `200` 和 `{ data, version }`。请检查 [data.status](./api.md#模块操作) 判断下载是否成功，外层版本号表示框架版本。

按[接入示例](./index.md)启动更新源和 Server，在项目目录另开终端执行以下命令。

```sh
curl -H "Content-Type: application/json" -d null http://127.0.0.1:3210/api/modules/updates/check
curl -H "Content-Type: application/json" -d null http://127.0.0.1:3210/api/modules/updates/download
curl -H "Content-Type: application/json" -d null http://127.0.0.1:3210/api/modules/updates/status
```

第一条返回 `available` 和目标版本 `1.1.0`，第二条返回 `downloading`。约两秒后重复最后一条，应看到 `ready` 和本地清单路径。直接用 `node server.cjs` 启动时，`/api/modules/updates/status` 还会返回 `canUpdateInPlace: false`。只有在 `status` 为 `ready` 且 `canUpdateInPlace` 为 `true` 时，才提示部署者保存 `manifest` 路径并[安排停服](../../guide/server-package.md#online)。这个路径会暴露本机目录信息，请只向可信入口开放查询权限。
