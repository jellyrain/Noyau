# 产品入口与业务模块 {#接入产品}

[ProductEntry](../api/product-entry.md#product-entry) 把页面和业务模块交给运行端。页面按**模块标识 + 操作名**调用业务逻辑。桌面 App 和独立 Server 可以共用这份配置。

## 产品入口

| 字段 | 如何填写 |
| --- | --- |
| `page` | 必填。包含 `index.html` 的页面目录，见[前端接入](./frontend.md) |
| `modules` | 必填。业务模块和[扩展模块](../extensions/index.md)组成的数组 |
| `verificationPage` | 独立 Server 的[访客验证页](./lan-access.md#提供产品验证界面)目录 |
| `managementAccess` | 按模块和操作名指定[操作权限](./management.md)，管理操作默认仅后台可用 |
| `maxDraftBytes` | 请求正文上限，单位为字节，默认 1 MiB |
| `migration` | [资料版本和迁移步骤](./migration.md)，默认 v1 |

## 注册业务模块 {#定义业务模块}

把 [ProductModule](../api/product-entry.md#product-module) 放入 `modules`。每个模块必须声明唯一的 `id` 和 `operations`。没有普通操作时传空对象。`system` 留给内置模块。

| 需求 | 模块字段 |
| --- | --- |
| 声明依赖 | `requires` 列出其他模块的标识，启动时检查 |
| 读写记录 | `models` 列出本模块可用的[模型](./save-data.md) |
| 调用时一起提交或撤销 | `operations` 按操作名注册 [Operation](../api/product-entry.md#operation) |
| 等待外部服务前后分别提交 | `actions` 注册 [ModuleAction](../api/module-runtime.md#module-actions)，名称不能与普通操作重复 |
| 接收变更通知 | `observable` 列出允许[订阅](../api/http/modules.md#observe)的无参读取操作 |
| 限制调用者 | `management` 列出需要授权的操作名 |
| 运行后台工作 | `background` 接收 [ModuleRuntime](../api/module-runtime.md#module-background) |

## 调用与返回 {#从页面读取应用名称}

[前端调用](./frontend.md#调用业务操作)的输入会传给操作的第一个参数 `input`。操作用第二个参数 `use` 读取或写入模型，返回 JSON 值。没有返回值时，成功响应里的 `data` 为 `null`。

普通操作成功提交后才返回结果。抛出异常时本次修改会回滚。输入不合法时可抛出 [InvalidDraft](../api/models.md#invalid-draft)，调用方会收到 HTTP 400。

[示例 · 在页面显示应用名称](../examples/product-entry.md)
