---
aside: false
---

# 核心 API

根据调用方式选择入口。直接发请求时查 HTTP 端点，在项目代码里调用框架时查对应的方法。

第一次接入时，建议先跟着[指南](../guide/quick-start.md)完成一个可运行的项目。本节用于查询具体接口的签名、参数和返回值。

## 方法与类型

| 开发任务 | 接口 |
| --- | --- |
| 声明页面与业务模块 | [ProductEntry](./product-entry.md#product-entry) |
| 定义模块和操作 | [ProductModule](./product-entry.md#product-module) · [Operation](./product-entry.md#operation) |
| 声明模型、增删改查记录 | [模型与集合](./models.md) |
| 在页面调用操作 | [callOperation()](./client.md#call-operation) |
| 管理独立 Server 的访问设置 | [system 模块操作](./system-access.md) |
| 启动桌面 App 或独立 Server | [runDesktop()](./desktop.md#run-desktop) · [serve()](./server.md#serve) |
| 清理缓存或声明快照模型 | [createCacheCleanup()](./product-entry.md#create-cache-cleanup) · [快照模型](./product-entry.md#snapshot-models) |

## HTTP 端点

| 开发任务 | 请求入口 |
| --- | --- |
| 调用业务模块 | [POST /api/modules/:module/:operation](./http/modules.md#call-operation) |
| 订阅模块的读取结果 | [GET /api/modules/:module/:operation](./http/modules.md#observe) |
| 读取或更新访问设置 | [GET /api/server/access](./http/server-access.md#get-access) · [POST /api/server/access](./http/server-access.md#set-access) |
| 分享地址、签发 key 和验证访客 | [GET /api/server/urls](./http/server-access.md#urls) · [POST /api/server/key](./http/server-access.md#key) · [POST /api/server/verify](./http/server-access.md#verify) |

## 扩展包 API

导入导出、后台任务、主题和推送的接口随各包单独说明。先在[扩展包总览](../extensions/index.md)选择所需能力，再查阅该包的方法或 HTTP 端点。
