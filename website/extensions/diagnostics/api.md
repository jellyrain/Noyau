# 诊断包 API

## createDiagnosticsModule() {#create-diagnostics-module}

从 `@rain-noyau/core/diagnostics` 导入，返回标识为 `diagnostics` 的 `ProductModule`。在产品入口的 `modules` 中与 `tasks` 一起注册。

```ts
function createDiagnosticsModule(options: { directory: string }): ProductModule
```

`directory` 必填，指定当前运行端保存诊断包的本机目录。空白路径会在创建模块时抛错。首次导出时自动创建目录，拒绝写入资料、产品页面和访客验证前端目录。

## diagnostics.export {#export}

```ts
type DiagnosticQuery = { runId: string } | { planId: string, at: number }
function callOperation(module: 'diagnostics', operation: 'export', query: DiagnosticQuery):
  Promise<{ data: { file: string }, version: string }>
```

- `runId` 是[任务列表](../tasks/api.md)返回的任务标识。导出这一项任务的所有已记录执行、来源计划和首次登记的可靠推送。
- `planId` 是执行计划的 `id`，`at` 是要核对的时刻，单位为 Unix 毫秒。选中一次受理时，也会列出合并进同一任务的其他来源计划。
- 两组参数只能选一组。标识须为框架生成的对应类型引用。不能从页面指定路径、附加日志或传入其他字段。
- 返回的 `file` 是本次新建的 UTF-8 JSON 文件名，不含目录。`version` 是框架版本。后台使用 `await runtime.call('diagnostics', 'export', query)`，直接得到 `{ file }`。

`managementAccess.diagnostics.export` 默认是 `'background'`。`'local'` 允许本机页面导出，`'guest'` 还允许获准的局域网访客在运行端生成文件。请单独评估写入本机磁盘的权限，产品负责保管和清理文件。[操作权限](../../guide/management.md)

## 文件内容

所有时间均为 Unix 毫秒。以下字段按导出时可查到的记录填写。

| 字段 | 含义 |
| --- | --- |
| `exportedAt` | 生成文件的时间 |
| `environment` | `host` 为 `desktop`、`server` 或 `null`，`version` 为核心包版本。仅指生成文件的运行端 |
| `plans[]` | `id`、查询时间 `at`、`due`、`status`、`reason`、`acceptedAt` 和 `runId`。状态和原因沿用[计划历史](../tasks/api.md)，无已知来源时为空数组 |
| `task` | `id`、`status` 和 `attempts`。查询计划时没有关联任务则为 `null` |
| `messages[]` | 每条消息的 `id`、包内渠道序号 `channel`、当前 `status` 和 `attempts`。没有关联任务或没有已知消息时为空数组。有任务但未启用可靠推送时为 `null` |

每项 `attempts` 按执行或发送序号列出 `attempt`、`startedAt`、`endedAt`、`status` 和 `error`。未知的时间为 `null`，例如旧版推送只保留最后一次明确失败的结果时，起止时间都为空。超时任务的 `timedOutAt` 表示本次执行的到期时间。已记录的停止请求另有 `stopRequest`，含 `requestedAt` 和 `reason`（`cancel` 或 `timeout`）。无法识别的分类以 `unknown` 表示。

| `error` | 含义 |
| --- | --- |
| `taskException` | 任务记录了异常。已提交的业务保存仍然有效 |
| `deliveryFailed` | 本次发送明确失败，后续尝试单独列出 |
| `receiptUnknown` | 本次发送结果待确认，不能据此重发 |
| `null` | 没有已记录的上述错误 |

不导出任意错误文本和回执内容。已清理或从未记录的历史不会从日志推测。输出仅供排查，无法导入。[使用指南](./index.md) · [请求和错误处理](./http.md)
