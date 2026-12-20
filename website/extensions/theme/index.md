# 主题切换与同步

保存主题选择，在多个页面和不同运行端上沿用同一标识。主题样式由产品提供。

[createThemeModule 参数与返回值](./api.md) · [HTTP 端点](./http.md)

## 安装 {#安装}

```sh
pnpm add --save-exact @rain-noyau/theme@0.8.0
```

## 注册模块 {#接入自己的产品}

从 `@rain-noyau/theme` 导入 `createThemeModule`。将返回的模块加入[产品入口](../../guide/product-entry.md)的 `modules`。

`createThemeModule(options)` 的 `themes` 列出非空且互不重复的主题标识。`defaultTheme` 须在列表内。目录为空或原主题被移除时，使用当前默认项。

## 页面调用

从 `@rain-noyau/theme/client` 导入客户端方法。

| 需求 | 方法 | 返回值 |
| --- | --- | --- |
| 订阅当前选择 | `watchTheme(signal)` | 异步迭代器，先返回当前标识，再返回变更后的标识 |
| 保存选择 | `selectTheme(id)` | 提交成功后返回已保存的标识 |
| 直接请求 | `theme.current`、`theme.select` | 响应的 `data` 为主题标识 |

组件卸载时中止订阅。保存回执丢失时，通过订阅读回当前值，避免重复提交。

[示例 · 主题选择器与跨页同步](../../examples/extensions/theme.md)
