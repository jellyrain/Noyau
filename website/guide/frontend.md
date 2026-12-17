# 前端接入

HTML、Vue 和 React 使用相同的业务接口。由 Noyau 加载页面，前端就能用相对路径访问当前运行端。

## 页面目录

| 前端 | `ProductEntry.page` 指向 | 调用方式 |
| --- | --- | --- |
| HTML 和浏览器原生 JavaScript | 存放 `index.html` 和静态资源的目录 | `fetch()` 请求[模块端点](../api/http/modules.md#call-operation) |
| Vue、React 等使用构建工具的项目 | 含 `index.html` 的构建输出目录 | 从 `@rain-noyau/extension-contract/client` 导入 [callOperation](../api/client.md#call-operation) |

前端项目需先[安装客户端依赖](./quick-start.md#创建项目)。修改源码后重新构建，再从桌面窗口或 `serve()` 返回的地址打开。单独启动前端开发服务器时，相对请求会发往开发服务器。

## 调用业务操作

| 项目 | 客户端 | HTTP |
| --- | --- | --- |
| 调用 | `callOperation(module, operation, input?)` | `POST /api/modules/:module/:operation` |
| 参数 | 模块 `id`、操作名、可选 JSON 输入 | 两个路径段分别编码，正文为 JSON，无参数发送 `null` |
| 成功 | Promise 解析为 `{ data, version }` | JSON 响应包含同名字段 |
| 失败 | HTTP 错误抛出 [OperationError](../api/client.md#operation-error) | 检查状态码并读取错误文本 |

`data` 是操作的返回值，`version` 是框架版本。需要监听变化时，在模块的 `observable` 中声明读取操作，再用 [GET 和 revision](../api/http/modules.md#observe) 等待变更。

## 请求失败

- **400** 检查输入字段和模型约束。
- **403** 检查[局域网验证](./lan-access.md)和[管理操作权限](./management.md)。
- **413** 检查正文大小和 [maxDraftBytes](../api/product-entry.md#product-entry)。
- **507** 检查资料目录的可用空间。

没有收到明确拒绝时，写入可能已经生效。重新读取记录，或用[业务唯一键](./unique-keys.md)防止重复写入。

[示例 · Vue 与 React 组件](../examples/frontend.md) · [示例 · 普通 HTML 页面](../examples/product-entry.md)
