# 检查与下载更新

查询高于当前版本的稳定版，下载与运行端、平台、架构和格式匹配的发布包。

[createUpdatesModule 参数与返回值](./api.md) · [HTTP 端点](./http.md)

## 安装 {#安装}

```sh
pnpm add --save-exact @rain-noyau/updates@0.7.1
```

## 注册模块 {#接入自己的产品}

从 `@rain-noyau/updates` 导入 `createUpdatesModule`。将返回的模块加入[产品入口](../../guide/product-entry.md)的 `modules`。

每个运行实例分别创建 `createUpdatesModule(options)`。在 [managementAccess.updates](../../guide/management.md) 按操作授权。

| 选项 | 如何配置 |
| --- | --- |
| `product`、`version` | 与当前产品标识和程序版本一致 |
| `source` | `manifestSource(url)` 读取发布清单，`githubReleases(repository)` 读取公开仓库正式版。使用可信 HTTPS 来源，本机回环调试可用 HTTP |
| `directory` | 专用下载目录，避开程序和资料目录 |
| `format` | Windows 默认 `zip`，安装版用 `exe`，Ubuntu 默认 `tar.gz` |
| `intervalMs` | 自动检查间隔，单位毫秒。省略时只手动检查 |

## 查询下载状态

`check` 返回 `current` 或 `available`。`download` 启动下载，`status` 查询进度。下载完成为 `ready`。运行端可用 `downloaded()` 取得已下载的信息。

- **桌面 App** 通过[安装时机](./desktop.md)选择立即安装或退出时安装。
- **独立 Server** 检查 `canUpdateInPlace`，使用本地清单[停服更新](../../guide/server-package.md#online)。

[示例 · 双端检查与下载更新](../../examples/extensions/updates.md)
