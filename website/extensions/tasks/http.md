# Tasks HTTP 端点

## POST /api/modules/tasks/list

在共享产品入口注册 Tasks 后，从产品页向该端点发送请求。请求正文使用 `null`，请求头设置 `Content-Type: application/json`。

```js
const response = await fetch('/api/modules/tasks/list', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: 'null',
})
console.log(await response.json())
```

成功时返回 HTTP 200。`data` 是本资料目录中各次触发的记录数组，`version` 是当前框架版本。空目录的 `data` 为 `[]`。下面是一条已完成记录的响应示例。

```json
{
  "data": [{
    "id": "tasks:run/20cb33f2-410c-46ac-bc45-d5ca16630164",
    "name": "record-uptime",
    "status": "completed"
  }],
  "version": "0.7.1"
}
```

[查看任务状态的含义](./api.md#tasks-list)

## 管理执行计划与手动运行 {#plans}

这些端点使用 `POST` 和 `Content-Type: application/json`。产品按操作名逐项授权，未获授权返回 HTTP 403。无效的时刻、时区、星期、起点、间隔、补跑方式、任务名称或不存在的计划标识会返回 HTTP 400。成功时返回 HTTP 200 和 `{ data, version }`，其中 `version` 是框架版本。[计划字段和返回值](./api.md#plans)

| 路径 | JSON 正文示例 | `data` |
| --- | --- | --- |
| `/api/modules/tasks/listPlans` | `null` | 计划数组 |
| `/api/modules/tasks/createPlan` | `{"name":"检查更新","kind":"daily","time":"09:00","timeZone":"Asia/Shanghai"}` | 新建的计划 |
| `/api/modules/tasks/updatePlan` | `{"id":"…","kind":"daily","time":"10:00","timeZone":"UTC"}` | 修改后的计划 |
| `/api/modules/tasks/pausePlan` | `{"id":"…"}` | 暂停后的计划 |
| `/api/modules/tasks/enablePlan` | `{"id":"…"}` | 启用后的计划 |
| `/api/modules/tasks/deletePlan` | `{"id":"…"}` | `true` |
| `/api/modules/tasks/run` | `{"name":"检查更新","input":"全量"}` | 任务标识，合并时返回等待任务的标识 |

创建计划、修改计划和手动运行都支持可选的 JSON 字段 `input`。例如，在每日计划中传 `"input":"日常"`，手动检查时传 `"input":"全量"`。产品声明[合并规则](./api.md#merge)后，两者可以共用一个标识。计划仍沿用原输入，修改时省略 `input` 保留原值，传 `null` 清空。分组无效或合并改变分组时返回 HTTP 400。普通 `list` 只返回标识、名称和状态。

创建和修改三种计划时都可以在正文中指定 `"catchUp":"latest"` 或 `"catchUp":"skip"`。前者只补最近一次，后者跳过错过的工作。创建时默认补最近一次，修改时默认沿用原设置。计划响应中的 `lastScheduledAt` 和 `lastRunId` 分别记录最近受理的计划时间和任务标识，均可能为 `null`。

在[检查更新示例](./index.md#daily)的本机页面控制台执行以下代码。先新建一条暂停的计划，再用返回的计划标识启用它。两次输出的 `id` 应相同，`nextAt` 从 `null` 变成未来的毫秒时间戳。

```js
async function task(operation, input) {
  const response = await fetch('/api/modules/tasks/' + operation, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  })
  if (!response.ok) throw new Error(await response.text())
  return (await response.json()).data
}

const paused = await task('createPlan', {
  name: '检查更新', kind: 'daily', time: '09:00', timeZone: 'Asia/Shanghai',
  catchUp: 'skip', enabled: false,
})
console.log(paused)
console.log(await task('enablePlan', { id: paused.id }))
```

继续调用上面的 `task()`。先创建每周一、三上海时间早上 6 点的计划，再把它改为从一分钟后开始，每隔十分钟检查一次。创建结果包含 `weekdays: [1, 3]`。修改后计划标识保持不变，`nextAt` 等于 `startAt`。页面用秒填写间隔，HTTP 请求使用毫秒。

```js
const weekly = await task('createPlan', {
  name: '检查更新', kind: 'weekly', weekdays: [1, 3],
  time: '06:00', timeZone: 'Asia/Shanghai',
})
console.log(weekly)
const startAt = Date.now() + 60_000
const fixed = await task('updatePlan', {
  id: weekly.id, kind: 'interval', startAt, intervalMs: 600_000,
})
console.log(fixed.id === weekly.id, fixed.nextAt === startAt)
```
