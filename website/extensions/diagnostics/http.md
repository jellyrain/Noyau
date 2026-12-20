# 诊断包 HTTP 端点

在产品中注册 `diagnostics` 与 `tasks` 后，向 `POST /api/modules/diagnostics/export` 发送 `Content-Type: application/json` 请求。[导出权限](./api.md#export)与历史查询权限分别检查。

| 查询 | JSON 正文示例 |
| --- | --- |
| 按任务 | `{"runId":"tasks:run/80436c63-aaee-413a-a409-9c1ad7c21e41"}` |
| 按计划时间 | `{"planId":"tasks:plan/e957e335-b5ed-43d2-8d2d-dd79a654a52c","at":1780275600000}` |

请替换为当前资料目录里的标识。成功时返回 HTTP 200 和新建文件的名称。文件保存在运行端，不能从公开页面地址下载。

```json
{
  "data": { "file": "diagnostics-bc790c4a-b9d7-4c49-9a5f-6c172e3b1b16.json" },
  "version": "0.1.0"
}
```

- HTTP 400 表示查询参数有误、找不到任务、历史记录无效或无法写入。先检查标识和时间，再检查输出目录、写入权限和剩余空间。计划缺少历史时会正常生成文件，状态为 `unknown`。
- HTTP 403 表示当前入口没有 `diagnostics.export` 权限，后台仍可调用。
- HTTP 404 表示尚未注册诊断模块或请求路径有误。

如果响应中断，先核对本机目录是否已生成完整文件。再次导出会创建新文件。

[文件内容](./api.md#文件内容) · [可运行示例](../../examples/extensions/diagnostics.md)
