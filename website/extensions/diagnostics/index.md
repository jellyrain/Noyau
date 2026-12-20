# 导出脱敏诊断包

昨天的提醒没有送到，维护者需要核对当时的执行经过。你可以选一次计划或一项任务，导出一个 JSON 文件。即使原机的日志已经轮转，另一端接管同一资料目录后也能导出保留下来的历史。

## 在产品入口接入

在产品根目录安装与运行端版本一致的核心包和[后台任务](../tasks/index.md)。已经注册任务的产品只需把 `diagnostics` 加到 `modules` 中。

```sh
pnpm add --save-exact @rain-noyau/core@0.8.0 @rain-noyau/tasks@0.8.0
```

```js [product.cjs]
const { homedir } = require('node:os')
const { join } = require('node:path')
const { createDiagnosticsModule } = require('@rain-noyau/core/diagnostics')
const { createTasksModule } = require('@rain-noyau/tasks')

const diagnostics = createDiagnosticsModule({
  directory: join(homedir(), '.reading-list', 'diagnostics'),
})

module.exports = {
  page: join(__dirname, 'ui'),
  modules: [
    createTasksModule([{ name: '检查更新', run() {} }]),
    diagnostics,
  ],
  managementAccess: {
    tasks: { run: 'local' },
    diagnostics: { export: 'local' },
  },
}
```

选一个仅当前系统用户可读写的本机目录，避开资料目录、产品页面和访客验证前端。需要核对投递时，同时保留启用了 `reliable: true` 的[推送模块](../push/index.md)。导出无需接入[本机日志](../logs/index.md)。

## 选择一次检查

`diagnostics.export` [默认只供后台调用](../../guide/management.md)。上例允许本机页面运行检查和导出，两项授权互相独立。允许页面查看任务或推送列表、详情和日志都不会开放导出。授权导出也不会开放详情。

下面的页面代码只在演示时运行一次检查。排查已有任务时，请直接使用任务列表中选定的 `id` 作为 `runId`，避免重新执行。

```js
import { callOperation } from '@rain-noyau/extension-contract/client'

const { data: runId } = await callOperation('tasks', 'run', { name: '检查更新' })
const { data } = await callOperation('diagnostics', 'export', { runId })
console.log(data.file)
```

页面显示 `diagnostics-<随机标识>.json`。文件在**当前运行端**配置的目录中，浏览器不会自动下载。打开它，核对 `task.id` 与 `runId` 是否一致。导出只读取当时的状态，不会等待任务结束。若状态仍是 `pending` 或 `running`，结束后可以用同一个标识再导出。

如果怀疑当天没有触发，改用计划标识和当时的计划时间。这个例子查询上海时间 2026 年 6 月 1 日上午 9 点。

```js
async function exportMorningCheck(planId) {
  const at = Date.parse('2026-06-01T09:00:00+08:00')
  const { data } = await callOperation('diagnostics', 'export', { planId, at })
  return data.file
}
```

## 读懂结果

1. 查看 `plans`。例如，`skipped` 和 `paused` 表示计划当时已停用。`unknown` 表示证据不足，不能据此推断机器关机。多条计划合并后会列出各自的时间和相同的 `runId`。
2. 查看 `task.attempts`。按序号核对每次执行的起止时间、停止请求和结果。没有结束记录时，结束时间保留为 `null`。
3. 查看 `messages`。每条可靠推送有独立编号。`attempts` 可以区分先失败后受理和结果仍待确认。渠道序号仅用于在本文件内区分渠道。受理不代表收件人已读。

导出不会运行任务、联系渠道或替换资料。包内只保留时间、关联标识、状态、固定错误类别和导出端信息。它排除了任务名称、进度原文、业务输入、渠道名称、完整目标、消息正文、去重键、凭据、回执和异常原文、本机路径和原始日志。需要这些细节时，在有权限的运行端核对。**诊断包不能用于恢复资料**，备份请使用[导出与导入资料](../transfer/index.md)。

[示例 · 从一次检查导出诊断包](../../examples/extensions/diagnostics.md) · [API 参考](./api.md) · [HTTP 端点](./http.md)
