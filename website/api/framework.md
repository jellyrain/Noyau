# API 参考

## 产品开发

- [产品声明](./product-entry.md) 定义共享的产品入口、前端构建目录和业务模块。
- [清理可重建缓存](./product-entry.md#create-cache-cleanup) 说明如何声明可清理的模型，并从保留的资料重建缓存。
- [前端模块调用](./client.md) 说明如何使用 `callOperation()`、读取返回值和处理错误。
- [手动导出与导入](./transfer.md) 说明如何声明导出标记和加密规则、将包读回空资料目录，以及确认后整份替换已有资料。

## 启动宿主

- [桌面 App](./desktop.md) 说明如何调用 `runDesktop()` 打开产品窗口。
- [独立 Server](./server.md) 说明如何调用 `serve()` 启动、取得本机地址和停服。

## 内置模块

- [局域网访问](./system-access.md) 列出 `system` 的管理与验证操作，以及对应的 HTTP API。
