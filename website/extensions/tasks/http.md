# Tasks HTTP 端点

## POST /api/modules/tasks/list

在共享产品入口注册 Tasks 后，从产品页向该端点发送请求。请求正文使用 `null`，请求头设置 `Content-Type: application/json`。

成功时返回 HTTP 200。`data` 是本资料目录中各次触发的记录数组，`version` 是当前框架版本。空目录的 `data` 为 `[]`。

[查看任务状态的含义](./api.md#tasks-list)

## POST /api/modules/tasks/detail

在产品入口的 `managementAccess.tasks.detail` 单独授权后，使用 `Content-Type: application/json` 提交 `{ "id": "tasks:run/…" }`，将示意标识换成任务列表中的 `id`。默认仅限后台，未获授权的页面请求返回 HTTP 403。标识缺失、无效或任务不存在时返回 HTTP 400。

成功时返回 HTTP 200 和 `{ data, version }`。`data` 包含 `id`、`name`、`status` 和按执行顺序排列的 [attempts](./api.md#tasks-detail)。没有执行经过时，`attempts` 为空数组。

## POST /api/modules/tasks/cancel

使用 `Content-Type: application/json` 提交 `{ "id": "tasks:run/…" }`，把 `id` 换成正在运行的任务标识。须单独授予 `managementAccess.tasks.cancel` 权限。未获授权返回 HTTP 403。标识缺失、无效或任务不存在时返回 HTTP 400。

成功时返回 HTTP 200 和 `{ data, version }`。`data` 为 `true` 表示已记录本次取消请求，为 `false` 表示任务未在运行或已有停止请求。通过 [tasks.detail](./api.md#tasks-detail) 核对实际结束时间和最终状态。

## 管理执行计划与手动运行 {#plans}

这些端点使用 `POST` 和 `Content-Type: application/json`。产品按操作名逐项授权，未获授权返回 HTTP 403。无效的时刻、时区、星期、起点、间隔、补跑方式、任务名称或不存在的计划标识会返回 HTTP 400。成功时返回 HTTP 200 和 `{ data, version }`，其中 `version` 是框架版本。[计划字段和返回值](./api.md#plans)

| 路径 | JSON 正文类型 | `data` |
| --- | --- | --- |
| `/api/modules/tasks/listPlans` | `null` | 计划数组 |
| `/api/modules/tasks/createPlan` | `Schedule & { name: string, enabled?: boolean }` | 新建的计划 |
| `/api/modules/tasks/updatePlan` | `Schedule & { id: string }` | 修改后的计划 |
| `/api/modules/tasks/pausePlan` | `{ id: string }` | 暂停后的计划 |
| `/api/modules/tasks/enablePlan` | `{ id: string }` | 启用后的计划 |
| `/api/modules/tasks/deletePlan` | `{ id: string }` | `true` |
| `/api/modules/tasks/run` | `{ name: string, input?: Json }` | 任务标识，合并时返回等待任务的标识 |

创建计划、修改计划和手动运行都支持可选的 JSON 字段 `input`。产品声明[合并规则](./api.md#merge)后，计划与手动运行可以共用一个标识。计划仍沿用原输入，修改时省略 `input` 保留原值，传 `null` 清空。分组无效或合并改变分组时返回 HTTP 400。普通 `list` 只返回标识、名称和状态。

创建和修改三种计划时都可以在正文中指定 `"catchUp":"latest"` 或 `"catchUp":"skip"`。前者只补最近一次，后者跳过错过的工作。创建时默认补最近一次，修改时默认沿用原设置。计划响应中的 `lastScheduledAt` 和 `lastRunId` 分别记录最近受理的计划时间和任务标识，均可能为 `null`。

[示例 · 创建、启用和修改计划](../../examples/extensions/tasks.md#requests)
