# 本机日志

要排查昨天的检查为什么超时，可以先查[后台任务](../tasks/index.md)和[可靠推送](../push/index.md)的执行历史。需要进一步核对当时的网络情况时，再到运行检查的机器上，按模块和级别筛选日志。

需要维护者协助时，可以[导出脱敏诊断包](../diagnostics/index.md)。原机日志已经轮转也能导出资料目录中保留的关键历史。

## 在产品入口接入

只使用模型读写的产品可以跳过这一步。需要记录日志时，在产品根目录安装提供 `/logs` 入口的 `@rain-noyau/core`，版本与运行端保持一致。

```sh
pnpm add --save-exact @rain-noyau/core@0.8.0
```

将下面的 `logs` 和 `scan` 加到[产品入口](../../guide/product-entry.md)的 `modules` 中。每次运行端启动后台工作，`scan` 都会写入一条事件。

```js
const { homedir } = require('node:os')
const { join } = require('node:path')
const { createLogsModule } = require('@rain-noyau/core/logs')

const logs = createLogsModule({
  directory: join(homedir(), '.reading-list', 'logs'),
  maxBytes: 1024 * 1024,
  maxFiles: 5,
})

const scan = {
  id: 'scan',
  operations: {},
  async background({ call }) {
    await call('logs', 'write', {
      module: 'scan', level: 'info', message: '启动检查',
    })
  },
}
```

选择当前系统用户独享的本机目录，避开资料目录、公开页面和自动同步的位置。各产品或同时运行的多个实例应分别指定目录。接管同一资料目录时，新机器上不会出现原机的详细日志。

## 查找事件

`logs.write` 和 `logs.list` 默认仅限后台调用。要在桌面 App 或独立 Server 本机页面排查，在产品入口设置 `managementAccess: { logs: { list: 'local' } }`。页面此时只能查询日志。查看业务列表的权限不会自动开放日志。[了解操作权限](../../guide/management.md)

```js
import { callOperation } from '@rain-noyau/extension-contract/client'

const { data } = await callOperation('logs', 'list', { module: 'scan', level: 'info' })
for (const event of data) {
  console.log(new Date(event.time).toLocaleString(), event.module, event.message)
}
```

首次运行后可看到时间、`scan` 和「启动检查」。没有查到时，先确认所在机器和日志目录，再去掉一个筛选条件。文件写满后自动轮转，超出保留数量的旧文件会被删除。轮转不影响资料目录中的执行历史。

## 减少敏感信息

只记录排查需要的时间、模块、阶段、错误类别和统计值。不要提交完整的请求、错误堆栈、渠道回显、用户输入、消息正文或凭据。日志模块只处理显式调用 `logs.write` 提交的文本，不会接管控制台输出。

写入前，Noyau 会把含有常见凭据格式的整条消息替换成 `[敏感信息已隐藏]`。对没有固定格式的值，可在创建模块时提供 `sensitiveValues`。例如，产品已注册[凭据模块](../credentials/index.md)时，可以定义下面的函数并把它传给 `createLogsModule({ directory, sensitiveValues })`。

```js
async function sensitiveValues() {
  const result = await credentials.resolve('bot-key')
  if (!result.available) throw new Error('无法核对凭据')
  return [result.value]
}
```

每次写入都重新获取要隐藏的值。回调失败时本次写入被拒绝。自动脱敏无法识别所有私有格式、拆分或转码后的值，也不会清理旧日志。分享前仍需检查本机路径和产品调试信息。

[示例 · 按模块排查本机警告](../../examples/extensions/logs.md) · [API 参考](./api.md) · [HTTP 端点](./http.md)
