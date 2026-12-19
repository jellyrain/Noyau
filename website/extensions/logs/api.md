# 本机日志 API

## createLogsModule() {#create-logs-module}

从 `@rain-noyau/core/logs` 导入。返回标识为 `logs` 的 `ProductModule`，在产品入口的 `modules` 中注册一次。

```ts
interface LogsOptions {
  directory: string
  maxBytes?: number
  maxFiles?: number
  sensitiveValues?(): readonly string[] | Promise<readonly string[]>
}

function createLogsModule(options: LogsOptions): ProductModule
```

| 参数 | 说明 | 默认值 |
| --- | --- | --- |
| `directory` | 本机专用目录，首次写入时自动创建。不能位于资料目录、产品页面或验证前端目录内 | 必填 |
| `maxBytes` | 单个文件的字节上限，包含 UTF-8 编码后的字段、JSON 标点和换行 | `1048576` |
| `maxFiles` | 保留文件的总数，含正在写入的文件 | `5` |
| `sensitiveValues` | 每次写入前返回要隐藏的非空字符串数组，按原文区分大小写匹配 | 只识别常见凭据格式 |

目录名不能为空，两个上限都须是正的安全整数。配置无效时创建模块会抛错。日志文件名为 `events-序号.jsonl`，每行一条 JSON 记录。追加后将超出上限时，从新文件开始写入并删除超出数量的旧文件。单条记录已超出上限时，缩短消息后再写入。

## logs.write 和 logs.list

```ts
type LogLevel = 'debug' | 'info' | 'warn' | 'error'
type LogEntry = {
  time: number
  module: string
  level: LogLevel
  message: string
}
```

页面使用 [callOperation()](../../api/client.md#call-operation)。两个操作在 `managementAccess.logs` 中[分别授权](../../guide/management.md)，默认只允许后台调用。

| 调用 | 参数 | 成功返回值 |
| --- | --- | --- |
| `callOperation('logs', 'write', { module, level, message })` | 三项均必填。消息须包含非空白字符 | `Promise<{ data: null, version: string }>` |
| `callOperation('logs', 'list', { module?, level? })` | 可省略任一条件，传 `null` 或 `{}` 查询全部保留记录 | `Promise<{ data: LogEntry[], version: string }>` |

- `time` 由运行端在写入时生成，单位为 Unix 毫秒。`version` 是框架版本。
- `module` 是写入者指定的来源，遵循[模块标识](../../api/product-entry.md#product-module)规则。建议仅允许后台写入，避免页面冒用来源。
- `level` 按指定级别精确匹配。两个条件同时提供时必须全部满足。结果按写入顺序排列，没有匹配项时返回空数组。
- `message` 包含已知敏感值、Bearer 或 Basic 认证信息、带账号的 URL、`password`、`token` 或 `apiKey` 等凭据字段赋值时，整条消息会被隐藏。来源中包含已知敏感值时拒绝写入。[敏感信息边界](./index.md#减少敏感信息)

后台通过 [runtime.call()](../../api/module-runtime.md#module-background) 使用相同操作名和参数。写入成功返回 `undefined`，查询成功直接返回记录数组。进程中断留下的未完成末行会跳过。写入遇到磁盘或连接问题时先按模块和时间查询，避免重复记录。

[接入与排查](./index.md) · [HTTP 端点](./http.md)
