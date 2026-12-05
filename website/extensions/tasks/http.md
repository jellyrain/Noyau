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
  "version": "0.5.0"
}
```

[查看任务状态的含义](./api.md#tasks-list)
