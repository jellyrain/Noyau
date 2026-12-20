# 从一次检查导出诊断包

准备[记事页示例](../notepad.md)的副本，沿用 `server.cjs`。在项目根目录按[接入说明](../../extensions/diagnostics/index.md)安装对应版本的包。下面模拟一次检查抛出异常，然后从本机页面导出。

## 模拟一次异常

把 `product.cjs` 替换为以下内容。任务会记录进度，再抛出含有业务输入的异常。只使用模拟数据，异常可能显示在终端。

```js [product.cjs]
const { join } = require('node:path')
const { createTasksModule } = require('@rain-noyau/tasks')
const { createDiagnosticsModule } = require('@rain-noyau/core/diagnostics')

const tasks = createTasksModule([{
  name: '检查更新',
  async run({ input, report }) {
    await report({ stage: '检查中', title: input })
    throw new Error('检查失败 ' + input)
  },
}])

module.exports = {
  page: join(__dirname, 'ui'),
  modules: [
    tasks,
    createDiagnosticsModule({ directory: join(__dirname, 'reports') }),
  ],
  managementAccess: {
    tasks: { run: 'local' },
    diagnostics: { export: 'local' },
  },
}
```

## 从本机导出

替换 `ui/index.html`。页面等任务进入「任务结果待确认」后才发起导出。这里只授权了运行和导出，无需授权读取任务详情。

```html [ui/index.html]
<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<title>诊断包</title>
<button>模拟一次异常并导出</button>
<pre></pre>
<script type="module">
  const output = document.querySelector('pre')

  async function post(path, input = null) {
    const response = await fetch('/api/modules/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
    if (!response.ok) throw new Error(response.status + ' ' + await response.text())
    return (await response.json()).data
  }

  document.querySelector('button').onclick = async () => {
    try {
      const runId = await post('tasks/run', { name: '检查更新', input: '示例收藏' })
      for (let i = 0; i < 50; i++) {
        const rows = await post('tasks/list')
        if (rows.find(row => row.id === runId)?.status === 'unconfirmed') {
          const { file } = await post('diagnostics/export', { runId })
          output.textContent = file
          return
        }
        await new Promise(resolve => setTimeout(resolve, 100))
      }
      output.textContent = '尚未记录异常，请核对任务列表'
    } catch (error) {
      output.textContent = error.message
    }
  }
</script>
</html>
```

1. 在项目根目录运行 `node server.cjs`，打开终端输出的本机地址。点击按钮后会看到一个文件名。
2. 在项目的 `reports` 目录里打开这个文件。`environment.host` 是 `server`，`task.status` 是 `unconfirmed`，`task.attempts[0].error` 是 `taskException`。搜索「示例收藏」「检查中」「检查失败」，文件中都找不到。
3. 停止服务，删掉 `managementAccess` 中的 `diagnostics` 授权，再次启动并点击按钮。页面显示 403，`reports` 中不会新增文件。

需要核对真实的发送结果时，参考[从计划查到推送](../update-reminders.md)，用已记录的任务标识直接导出。[诊断包 API](../../extensions/diagnostics/api.md)
