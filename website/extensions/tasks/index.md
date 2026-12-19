# 后台任务与执行计划 {#用后台任务保存资料}

定时运行任务、手动触发或查询执行记录。任务和计划保存在资料目录里。

[createTasksModule 参数与返回值](./api.md) · [HTTP 端点](./http.md)

## 安装 {#安装}

```sh
pnpm add --save-exact @rain-noyau/tasks@0.7.1
```

## 注册模块 {#接入自己的产品}

从 `@rain-noyau/tasks` 导入 `createTasksModule`。将返回的模块加入[产品入口](../../guide/product-entry.md)的 `modules`。

`createTasksModule(tasks, options?)` 接收任务列表。每项用唯一的 `name` 标识任务，在 `run(context)` 中处理请求。两端使用相同的名称才能接管待执行记录。

| 触发方式 | 配置或操作 | 返回结果 |
| --- | --- | --- |
| 固定间隔 | `trigger` 使用 [every(milliseconds)](./api.md#every) | 运行端就绪后按间隔触发 |
| 每日或每周 | [执行计划](./api.md#plans) | 计划标识、下次时间和最近受理记录 |
| 手动运行 | `tasks.run` | 受理的任务标识，完成状态查 [tasks.list](./api.md#tasks-list) |

## 执行计划与权限 {#daily}

用 `listPlans` 查询，`createPlan`、`updatePlan` 编辑，`pausePlan`、`enablePlan` 切换，`deletePlan` 删除。计划管理和手动运行需在 [managementAccess.tasks](../../guide/management.md) 逐项授权。

`time` 使用 `HH:mm`，`timeZone` 指定时区。每周计划的 `weekdays` 从周一 `1` 到周日 `7`。错过触发时，`catchUp` 默认 `latest`，只补最近一次，`skip` 全部跳过。

## 核对一次计划是否触发 {#plan-history}

昨天上午 9 点没收到提醒，可以把计划标识和当时的时间戳交给 [tasks.planHistory](./api.md#plan-history)。即使今天改过计划，仍能查到昨天使用的时区、是否启用、是否到期，以及准时受理、补跑或跳过的原因。请单独授权 `managementAccess.tasks.planHistory`。

查到 `runId` 后，用它[核对任务进度](#progress)。若结果为 `unknown`，请显示「无法判断」，仅凭缺少任务记录无法断定当时停机了。[试用漏发排查示例](../../examples/extensions/tasks.md#plan-history)

任务登记了可靠推送时，还可以[从计划查到每次投递的回执](../../examples/update-reminders.md#trace)。从消息查回任务后，用 [tasks.sourcePlans](./api.md#source-plans) 核对合并前的各条计划。

## 合并和重试 {#merge}

同名同组的等待请求可以通过 [merge](./api.md#merge) 合并。已开始的任务不再合并。只有确保按同一任务标识重复执行也能得到正确结果时才开启 `safeToRetry`，默认关闭。

## 按任务标识核对进度 {#progress}

在任务的 `run` 里调用 `await report({ stage: '已检查', completed: 30 })`。用 [tasks.detail](./api.md#tasks-detail) 传入任务标识，就能查看每次执行的起止时间、耗时、最后进度和异常。详情默认仅供后台调用。要让本机页面也能查询，请设置 `managementAccess.tasks.detail` 为 `'local'`。

如果任务结果待确认，先用任务标识核对已保存的业务记录。任务抛错前已成功提交的修改仍然有效。[运行检查更新示例](../../examples/extensions/tasks.md#progress)

## 取消正在运行的任务 {#cancel}

要让用户在本机页面取消检查，设置 `managementAccess.tasks.cancel` 为 `'local'`，再用任务标识调用 [tasks.cancel](./api.md#tasks-cancel)。如果希望每次检查超过 30 秒就自动请求停止，在任务声明里加上 `timeoutMs: 30_000`。

在开始下一步工作前调用 `signal.throwIfAborted()`。收到通知后，任务可以先收尾。同组下一项会等本次执行结束。已保存的进度和已登记的待发消息仍然有效。

在详情的最后一次执行中查找 `stopRequest`。有停止请求且状态仍为 `running` 时，可以显示「正在停止」。确认中止后显示 `stopped`。如果超时后任务仍成功完成，状态为 `completed`，`timedOutAt` 保留到期时间。同步代码阻塞计时器时，任务可能已经超时却没收到停止请求。[试用取消和超时示例](../../examples/extensions/tasks.md#cancel)

## 重试已中断的任务 {#retry}

先按任务标识核对业务结果和最后一次执行。若任务为 `unconfirmed` 或 `stopped`，并且声明了 `safeToRetry: true`，可以把任务标识和这次执行的 `attempt` 交给 [tasks.retry](./api.md#tasks-retry)。允许本机页面操作时，请设置 `managementAccess.tasks.retry` 为 `'local'`。

重试沿用原标识和输入。要从第 61 项继续，产品应把前 60 项的处理结果和业务进度一起保存，在 `run` 中按标识读回进度。要发起另一项独立检查，请使用 `tasks.run`。[试用新触发和原任务重试](../../examples/extensions/tasks.md#retry)

## 换端与恢复 {#restore}

接管原目录会延续待执行的工作。通过 [Transfer](../transfer/index.md) 恢复历史时，旧任务不会重新执行，启用的计划从下一个未来时刻开始。

[示例 · 定时检查、合并请求和换端接管](../../examples/extensions/tasks.md)
