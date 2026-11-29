---
aside: false
---

# 桌面 App

## runDesktop() {#run-desktop}

从 `@rain-noyau/desktop` 导入。在 Electron 主进程的入口调用它，框架会注册页面协议、等待应用就绪并打开主窗口。

```ts
function runDesktop(product: ProductEntry, directory: string): Promise<BrowserWindow>
```

- `product` 指定要加载的页面和业务模块。
- `directory` 指定资料目录。目录尚未创建时，框架会创建它。
- 页面加载后，Promise 返回 Electron 的 `BrowserWindow`。资料目录已由其他实例占用时，桌面端显示提示，Promise 拒绝。
- 两个实例同时打开同一资料目录时，其中一个取得使用权，另一个收到占用提示。通过目录别名启动也遵循这一规则。
