# 桌面通知

使用系统通知提醒当前桌面用户。点击通知会恢复并聚焦原来的主窗口。

[createDesktopChannel 参数与返回值](./api.md) · [HTTP 端点](./http.md)

## 安装 {#安装}

```sh
pnpm add --save-exact @rain-noyau/push@0.7.1 @rain-noyau/push-desktop@0.7.1
```

## 注册渠道 {#接入自己的产品}

从 `@rain-noyau/push-desktop` 导入 `createDesktopChannel`。

`createDesktopChannel({ title })` 返回标识为 `desktop` 的渠道。每个产品入口创建一个实例，并将同一个实例交给 [Push](../push/index.md) 和 [DesktopProduct.notifications](../../api/desktop.md#run-desktop)。

| 字段 | 取值 |
| --- | --- |
| `title` | 非空白的系统通知标题 |
| `target` | 只接受 `'local'` |
| `message` | 通知正文 |

## 可用性与结果

仅支持即时发送。Server 接管、系统不支持或未绑定桌面宿主时返回 `unavailable`。收到系统显示事件后返回 `accepted`，无法据此判断用户是否已读。通过可靠推送登记的桌面通知会标为 `skipped`，随后不补发。

开启[托盘驻留](../../guide/desktop-package.md#tray)后，隐藏窗口仍可通过通知唤回。

[示例 · 点击通知回到原窗口](../../examples/extensions/push-desktop.md)
