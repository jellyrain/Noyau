# Cache API

## createCacheModule()

从 `@rain-noyau/cache` 导入，在共享产品入口中调用。

```ts
function createCacheModule(categories: readonly string[]): CacheModule
```

`categories` 列出产品明确允许清理的文件类别。名称以英文字母或数字开头，其余字符可以是英文字母、数字、点、下划线和连字符。区分大小写，重复名称只统计一次。返回标识为 `cache` 的产品模块。

缓存文件的内容和使用顺序保存在资料目录独立的 `noyau-cache.sqlite` 中。扩展只统计和清理当前声明的类别。取消某个类别的声明后，已存内容会保留，重新声明后才能继续使用或清理。请勿把这个文件名用于其他资料。

## cache.withFile()

```ts
function withFile<T>(
  context: Pick<ActionContext, 'directory' | 'signal'>,
  category: string,
  key: string,
  build: () => Uint8Array | null | Promise<Uint8Array | null>,
  read: (bytes: Uint8Array) => T | Promise<T>
): Promise<T | null>
```

- `context` 传入当前模块动作的上下文或后台运行时。请在动作或后台工作结束前等待返回的 Promise。
- `category` 必须是已声明的类别。`key` 是非空字符串。同一目录、同一类别下，共用标识的内容必须一致。请将原件摘要、尺寸或生成算法版本的变化体现在标识或类别中。
- `build` 在未命中时提供字节，可以重新生成或下载。并发请求共享首个请求的结果。返回 `null` 表示暂时没有内容，整个调用返回 `null`，不会运行 `read`。抛出错误时本次生成失败，下次可以重试。
- `read` 收到一份独立的字节副本。返回值作为调用结果。请在这里完成读取，异步读取请返回 Promise。所有读取方都结束后才解除保护，读取失败也会释放。

此方法只在产品代码中使用。扩展不向页面提供按路径下载、写入或删除文件的接口。相册示例的本机操作 `notes.preview({ photo, category, content? })` 用原图引用查询缩略图或预览图，未命中返回 `null`。页面读取原图并缩放后，再传入 PNG 的 Base64 字符串 `content`，得到缓存的 Base64 内容。

## 管理操作

默认只允许后台调用。产品可通过 `managementAccess.cache` 逐项允许本机或访客调用。页面使用 `callOperation()`，下表中的结果来自响应的 `data`。

| 调用方式 | 行为 |
| --- | --- |
| `callOperation('cache', 'stats')` | 查询容量与分类占用 |
| `callOperation('cache', 'setCapacity', { bytes })` | 设置所有已声明类别合计的容量上限并执行淘汰。传非负安全整数，单位为字节。传 `null` 恢复默认的无上限设置 |
| `callOperation('cache', 'clear', { category })` | 清理这一类中没有正在读取的文件。省略整个参数时清理全部已声明类别 |

三个操作都返回操作后的统计。

```ts
type CacheStats = {
  capacity: number | null
  bytes: number
  categories: { category: string; files: number; bytes: number }[]
}
```

`bytes` 只计算文件内容的字节数，不含索引和存储开销。`categories` 按声明顺序列出每类的文件数和内容字节数。

容量随资料目录保留。调低容量或写入新文件后，优先淘汰最久没有使用的文件。使用中的文件可能使占用暂时超过上限，释放后自动继续淘汰。手动清理会跳过正在读取的文件，如需删除可在释放后再次清理。

[安装与接入](./index.md) · [HTTP 端点](./http.md)
