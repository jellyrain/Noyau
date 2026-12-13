---
aside: false
---

# 独立 Server

## serve() {#serve}

从 `@rain-noyau/server` 导入。在 Node.js 中启动独立 Server，供本机浏览器访问。

```ts
function serve(product: HostProduct, directory: string, port?: number, options?: {
  retryMigration?: boolean
  upgradeId?: string
  confirmUpgrade?(url: string): void | Promise<void>
}): Promise<{
  url: string
  close: () => Promise<void>
}>
```

- `product` 和 `directory` 分别指定产品入口与资料目录。
- `port` 默认是 `3210`。传入 `0` 让系统分配可用端口。
- 用户确认重试迁移后，传入 `{ retryMigration: true }` 作为第四个参数。[迁移历史资料](../guide/migration.md)
- 使用 [固定入口](./product-entry.md#launch-product) 时，把它给出的 `upgradeId` 原样传入。首次监听后会从本机 URL 调用 `product.upgrade.read` 指定的操作，产品确认后由核心记录成功。恢复后的启动日志包含失败阶段、实际程序版本、目录和资料版本。
- 自行切换程序时，传入 `confirmUpgrade(url)`。开始监听后，通过传入的本机 URL 调用产品读取接口。确认整次升级成功后返回，框架才清理迁移保护点并启动任务。启动或确认失败会关闭会话并恢复起始资料版本。
- 启动后，从 `url` 读取实际的 `127.0.0.1` 访问地址。调用并等待 `close()` 后，其他实例就可以接管资料目录。

启动时使用本机访问。产品可在运行中开启局域网访问。[system 模块操作](./system-access.md) · [局域网 HTTP 端点](./http/server-access.md)
