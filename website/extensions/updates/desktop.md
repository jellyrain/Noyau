# 桌面更新的安装时机

桌面端的 `updates.install` 只接受安装时机。更新包和清单由运行端选择，页面不能自行指定文件。

## 启用条件

- 从[支持升级的桌面包](../../guide/desktop-package.md#upgrade)启动。把产品工厂收到的 `update` 和 `format` 分别传给 [createUpdatesModule](./api.md) 的 `install` 和 `format`。
- 在 `managementAccess.updates` 中单独授权 `install`。
- 等待 `status` 返回 `ready`，再通过 [HTTP](./http.md) 或客户端调用。

## 参数与行为

| `when` | 何时安装 |
| --- | --- |
| `'now'` | 发起正常退出，等待在途写入和后台工作收尾，然后安装 |
| `'onExit'` | 继续使用当前版本，下一次正常退出时安装。托盘驻留期间关窗只会隐藏窗口 |

返回的 `data` 包含 `when` 和目标产品版本 `version`。重复提交同一选择会返回原结果，改选其他时机会被拒绝。立即安装时窗口可能先于回执关闭。

新版从原资料目录读回并确认成功后才恢复写入。安装失败时，按[升级与回档](../../guide/upgrade.md)核对原入口和读回结果。

[示例 · 在便携版选择安装时机](../../examples/extensions/desktop-update.md)
