# 核心 API 索引 {#核心-api}

按任务查阅方法和类型。用 `fetch()` 发送请求时，请查 [HTTP 端点](#http-端点)。扩展包的接口见[扩展包索引](../extensions/index.md)。

## 方法与类型

| 开发任务 | 接口 |
| --- | --- |
| 注册页面和模块 | [ProductEntry](./product-entry.md#product-entry) · [ProductModule](./product-entry.md#product-module) |
| 定义一次业务操作 | [Operation](./product-entry.md#operation) · [InvalidDraft](./models.md#invalid-draft) |
| 使用模型和集合 | [defineModel()](./models.md#define-model) · [use()](./models.md#use-model) |
| 读写记录 | [create()](./models.md#create) · [get()](./models.md#get) · [update()](./models.md#update) · [remove()](./models.md#remove) |
| 从页面调用操作 | [callOperation()](./client.md#call-operation) · [OperationError](./client.md#operation-error) |
| 管理局域网访问 | [system 内置模块](./system-access.md) |

## 启动与打包

| 运行端 | 启动 | 打包 | 更新 |
| --- | --- | --- | --- |
| 桌面 App | [runDesktop()](./desktop.md#run-desktop) | [packDesktop()](./desktop.md#pack-desktop) | [产品工厂](./desktop.md#desktop-update) |
| 独立 Server | [serve()](./server.md#serve) | [packServer()](./server.md#pack-server) | [更新命令](./server.md#commands) |

## HTTP 端点

| 请求 | 用途 |
| --- | --- |
| [POST /api/modules/:module/:operation](./http/modules.md#call-operation) | 调用业务操作 |
| [GET /api/modules/:module/:operation](./http/modules.md#observe) | 订阅读取结果 |
| [GET /api/server/access](./http/server-access.md#get-access) | 读取访问设置 |
| [POST /api/server/access](./http/server-access.md#set-access) | 修改访问设置 |
| [GET /api/server/urls](./http/server-access.md#urls) | 获取分享地址 |
| [POST /api/server/key](./http/server-access.md#key) | 生成临时 key |
| [POST /api/server/verify](./http/server-access.md#verify) | 验证访客 |

## 核心与扩展开发

| 开发任务 | 接口 |
| --- | --- |
| 分步保存或执行后台工作 | [ModuleAction](./module-runtime.md#module-actions) · [ModuleRuntime](./module-runtime.md#module-background) |
| 清理缓存或跨模块复制资料 | [createCacheCleanup()](./module-runtime.md#create-cache-cleanup) · [ModelSnapshot](./module-runtime.md#snapshot-models) |
| 迁移历史资料，管理会话 | [migration](./session.md#migration) · [openProduct()](./session.md#open-product) |
| 绑定资料目录，切换程序 | [bindProductDirectory()](./launcher.md#bind-product-directory) · [launchProduct()](./launcher.md#launch-product) |
| 确认新版首次启动 | [UpgradeDeclaration](./launcher.md#upgrade-declaration) |
