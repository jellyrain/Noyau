---
aside: false
---

# 桌面 App

## runDesktop() {#run-desktop}

从 `@rain-noyau/desktop` 导入。在 Electron 主进程的入口调用它，框架会注册页面协议、等待应用就绪并打开主窗口。

```ts
function runDesktop(product: ProductEntry, directory: string, options?: {
  retryMigration?: boolean
  confirmUpgrade?(window: BrowserWindow): void | Promise<void>
}): Promise<BrowserWindow>
```

- `product` 指定要加载的页面和业务模块。
- `directory` 指定资料目录。目录尚未创建时，框架会创建它。
- 用户确认重试上一次失败的迁移后，传入 `{ retryMigration: true }`。[迁移历史资料](../guide/migration.md)
- 随升级迁移时，传入 `confirmUpgrade(window)`。主窗口加载后，通过产品页面读回原目录中的预期数据。确认整次升级成功后返回，框架才清理迁移保护点并启动任务。抛错或返回被拒绝的 Promise 会关闭会话并回到起始资料版本。
- 页面加载后，Promise 返回 Electron 的 `BrowserWindow`。资料目录已由其他实例占用时，桌面端显示提示，Promise 拒绝。
- 两个实例同时打开同一资料目录时，其中一个取得使用权，另一个收到占用提示。通过目录别名启动也遵循这一规则。
