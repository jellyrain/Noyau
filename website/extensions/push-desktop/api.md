# 桌面通知 API 参考

## createDesktopChannel()

从 `@rain-noyau/push-desktop` 导入。在[共享产品入口](./index.md#接入自己的产品)中创建一次。

```ts
function createDesktopChannel(options: { title: string }): DesktopChannel
```

- `title` 是系统通知的标题。必须包含非空白字符，否则抛出 `TypeError`。
- 返回实现 [PushChannel](../push/api.md#pushchannel) 的 `DesktopChannel` 实例。标识 `id` 固定为 `'desktop'`，唯一目标是字符串 `'local'`，不接受凭据引用。`message` 是通知正文。
- 将同一个实例注册到推送模块和 [`DesktopProduct.notifications`](../../api/desktop.md#run-desktop)。每个产品入口分别创建实例。

### 宿主绑定

```ts
interface DesktopChannel extends PushChannel {
  attach(Notification: NotificationSource, showWindow: () => void): () => void
}

interface NotificationSource {
  new(options: { title: string, body: string }): DesktopNotification
  isSupported(): boolean
}

interface DesktopNotification extends NodeJS.EventEmitter {
  show(): void
  close(): void
}
```

`runDesktop()` 创建主窗口后自动调用 `attach()`，传入 [Electron 的 Notification](https://www.electronjs.org/docs/latest/api/notification) 和恢复该窗口的函数。返回的解绑函数用于退出或启动失败时关闭通知。重复绑定同一实例会抛错。产品页面无需也不能调用这个方法。

## 发送结果

通过 [Push 客户端方法](../push/api.md#managed) 启停渠道和检查可用性。`testPushConnection({ channel: 'desktop' })` 检查启用状态、宿主绑定和系统支持情况，不创建通知。系统仍可能在实际发送时拒绝显示。

`sendPush({ channel: 'desktop', target: 'local', message })` 与 `sendTestPush({ channel: 'desktop', message })` 都返回 `Promise<PushRecord>`。查看 `result.status` 判断结果。

| 状态 | 含义 |
| --- | --- |
| `accepted` | 收到系统的 `show` 事件，`receipt` 为「系统已显示通知」。用户是否阅读请另行核对。 |
| `unavailable` | 渠道已停用、独立 Server 接管、未绑定桌面宿主或系统不支持通知。查看 `reason`。 |
| `failed` | 通知创建失败、显示时抛错或收到系统的 `failed` 事件。 |
| `unconfirmed` | 3 秒内没收到显示回执，或等待回执时退出、关闭通知。请先核对实际结果。 |

点击通知会恢复并聚焦绑定的主窗口，不创建新实例。关闭已有通知不会停用渠道、修改已接受的回执或触发重发。系统可能漏报关闭事件，驻留期间最多保留 100 条活动通知，超出时关闭最早的一条。

`immediateOnly` 为 `true`。启用可靠推送后，若用 `registerPush()` 首次登记桌面通知，会得到 `skipped` 历史和去重依据，`attempts` 为 `0`。切换运行端、恢复可用或重新启用渠道都不会重放这些消息。
