# Theme 方法与模块操作

## createThemeModule()

从 `@rain-noyau/theme` 导入。在共享产品入口将返回的模块加入 `modules`。

```ts
function createThemeModule(options: {
  themes: readonly string[]
  defaultTheme: string
}): ProductModule
```

`themes` 列出稳定的标识。每个标识使用有效的 Unicode 文本，须包含非空白字符，且不能与其他标识重复。`defaultTheme` 须在其中。声明无效时抛出错误。返回的模块标识为 `theme`。空目录和新版已移除原选择的目录都使用当前声明的默认项。

## watchTheme()

从 `@rain-noyau/theme/client` 导入，在产品页面订阅当前选择。

```ts
function watchTheme(signal: AbortSignal): AsyncGenerator<string>
```

迭代首次返回当前主题标识，之后在选择变化时返回新标识。连接中断后自动重试读取，恢复时直接取得当前选择。将每个标识应用到产品自己的样式。在组件卸载时调用对应的 `AbortController.abort()` 结束订阅。产品未注册主题模块时迭代结束。

## selectTheme()

从 `@rain-noyau/theme/client` 导入。

```ts
function selectTheme(id: string): Promise<string>
```

`id` 是产品已注册的标识。Promise 在核心提交本次选择后兑现，返回本次已保存的标识。此时才可提示「主题选择已保存」。收到明确拒绝时，`OperationError.rejected` 为 `true`。回执丢失时显示「主题选择保存结果待确认」，从订阅读回当前选择，避免自动重复提交。其他页面的订阅通知只用于应用样式。

## 模块操作

使用 `@rain-noyau/extension-contract/client` 的 `callOperation()` 时，以下操作返回的 Promise 均包含 `{ data: string, version: string }`。

| 调用 | 返回的 `data` |
| --- | --- |
| `callOperation('theme', 'current')` | 资料目录中当前适用的主题标识 |
| `callOperation('theme', 'select', 'dark')` | 本次成功提交的标识 `dark` |

[安装与接入](./index.md) · [HTTP 端点](./http.md)
