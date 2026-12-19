# Tasks HTTP 端点

## POST /api/modules/tasks/list

在共享产品入口注册 Tasks 后，从产品页向该端点发送请求。请求正文使用 `null`，请求头设置 `Content-Type: application/json`。

成功时返回 HTTP 200。`data` 是本资料目录中各次触发的记录数组，`version` 是当前框架版本。空目录的 `data` 为 `[]`。

[查看任务状态的含义](./api.md#tasks-list)

## POST /api/modules/tasks/detail

在产品入口的 `managementAccess.tasks.detail` 单独授权后，使用 `Content-Type: application/json` 提交 `{ "id": "tasks:run/…" }`，将示意标识换成任务列表中的 `id`。默认仅限后台，未获授权的页面请求返回 HTTP 403。标识缺失、无效或任务不存在时返回 HTTP 400。

成功时返回 HTTP 200 和 `{ data, version }`。`data` 包含 `id`、`name`、`status` 和按执行顺序排列的 [attempts](./api.md#tasks-detail)。没有执行经过时，`attempts` 为空数组。

## GET /api/modules/tasks/list 和 GET /api/modules/tasks/detail {#observe}

两者沿用上方对应查询的权限和 `data` 字段。订阅列表时省略 `input`。订阅详情时，传入编码后的 `{ id }`，例如用 `new URLSearchParams({ input: JSON.stringify({ id }) })` 生成查询参数。仅有列表权限时，直接请求详情也会返回 HTTP 403。

成功响应额外包含 `revision`，可用于[等待下一次变化](../../api/http/modules.md#observe)。收到 HTTP 204 时保留已显示的结果，携带相同的参数继续等待。

## POST /api/modules/tasks/cancel

使用 `Content-Type: application/json` 提交 `{ "id": "tasks:run/…" }`，把 `id` 换成正在运行的任务标识。须单独授予 `managementAccess.tasks.cancel` 权限。未获授权返回 HTTP 403。标识缺失、无效或任务不存在时返回 HTTP 400。

成功时返回 HTTP 200 和 `{ data, version }`。`data` 为 `true` 表示已记录本次取消请求，为 `false` 表示任务未在运行或已有停止请求。通过 [tasks.detail](./api.md#tasks-detail) 核对实际结束时间和最终状态。

## POST /api/modules/tasks/retry

使用 `Content-Type: application/json` 提交 `{ "id": "tasks:run/…", "attempt": 1 }`。把 `id` 换成任务标识，`attempt` 换成已核对的最近一次执行序号。只接受这两个字段。须单独授予 `managementAccess.tasks.retry` 权限，未获授权返回 HTTP 403。任务不存在、标识无效、序号缺失或不是正的安全整数、传入其他字段时返回 HTTP 400。

成功时返回 HTTP 200 和 `{ data, version }`。`data` 为 `true` 表示已受理重试，完成状态请用 [tasks.detail](./api.md#tasks-detail) 查询。`false` 表示本次没有排队，包括执行序号过期、重复请求和不符合[安全重试条件](./api.md#tasks-retry)的情况。

## POST /api/modules/tasks/planHistory

用 `Content-Type: application/json` 提交 `{ "id": "tasks:plan/…", "at": 1780534800000 }`。请将示意标识换成实际的计划标识。`at` 是要查询的计划时间，示例对应上海时间 2026 年 6 月 4 日上午 9 点。

成功时返回 HTTP 200 和 `{ data, version }`。`data` 包含当时的排期、是否到期、计划时间、受理时间、任务标识、处理状态及原因。缺少历史时返回 `status: 'unknown'`。[查询结果与原因](./api.md#plan-history)

页面需单独授权 `managementAccess.tasks.planHistory`，默认仅供后台调用。未授权返回 HTTP 403。缺少标识或时间戳无效时返回 HTTP 400。

## POST /api/modules/tasks/sourcePlans

使用 `Content-Type: application/json` 提交 `{ "id": "tasks:run/…" }`，把示意标识换成实际任务标识。成功时返回 HTTP 200，`data` 是[计划标识和原计划时间](./api.md#source-plans)组成的数组。没有记录时为 `[]`。

缺少非空文本标识时返回 HTTP 400。需单独设置 `managementAccess.tasks.sourcePlans`，未授权的页面返回 HTTP 403。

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
