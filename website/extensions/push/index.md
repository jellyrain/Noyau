# 即时发送与可靠推送

将一条消息交给已注册的渠道，并保留每次投递的结果。

[createPushModule 参数与返回值](./api.md) · [HTTP 端点](./http.md)

## 安装 {#安装}

```sh
pnpm add --save-exact @rain-noyau/push@0.8.0
```

## 注册模块 {#接入自己的产品}

从 `@rain-noyau/push` 导入 `createPushModule`。将返回的模块加入[产品入口](../../guide/product-entry.md)的 `modules`。

`createPushModule(channels, options?)` 将各个渠道实例注册到 `push`。可以接入[桌面通知](../push-desktop/index.md)、[QQ 官方机器人](../push-qq-bot/index.md)、[OneBot](../push-qq-onebot/index.md) 或实现自定义 [PushChannel](./api.md#pushchannel)。

## 选择发送方式 {#reliable}

| 方式 | 方法 | 投递时机 |
| --- | --- | --- |
| 即时发送，默认可用 | `sendPush(input)` | 立即尝试一次 |
| 可靠推送，需开启 `reliable` | [registerPush(use, input)](./api.md#register-push) | 在业务事务内登记，提交成功后由当前运行端投递 |

可靠推送按渠道、目标和 `dedupKey` 去重。相同内容返回原记录，正文冲突会撤销本次保存。登记成功后还要查投递状态。

任务调用业务操作登记消息时，框架会在同一笔保存中记录首次登记的任务标识。通过 [getPushSourceTask()](./api.md#source) 查回任务，或用 [listTaskPushIds()](./api.md#source) 查看它登记的消息。[从计划追到回执，再从消息反查任务](../../examples/update-reminders.md#trace)

## 渠道管理 {#managed}

开启 `managed` 后，可通过[渠道配置与测试](./api.md#managed)读取渠道、配置目标、切换启用状态或试发消息。两端需保持一致的管理选项。

### 凭据 {#credentials}

给 `credentials` 传入[凭据模块](../credentials/index.md)。需要鉴权的渠道在投递时解析引用。缺少凭据时先核对当前端可用的来源。

## 回执与重试 {#push-result}

先用 `listPushRecords()` 找到可靠推送的消息编号。要了解一次重试前发生了什么，在产品入口为本机页面声明 `managementAccess: { push: { detail: 'local' } }`，再调用 [getPushDetail({ id })](./api.md#detail) 核对每次投递的时间和回执。[查看排查示例](../../examples/extensions/push.md#detail)

`accepted` 表示渠道已受理，无法据此判断收件人是否已读。`unconfirmed` 表示发送结果待确认，请先核对渠道的接收记录。详见[重试条件](./api.md#retry)。

如果只有一条可靠推送明确失败，可以单独授权 `retry: 'local'`，让用户选中这条记录并调用 [retryPush({ id, attempts })](./api.md#manual-retry)。重试沿用原消息，不会重新执行业务检查或重发其他消息。[运行手动重试示例](../../examples/extensions/push.md#manual-retry)

<span id="handoff"></span><span id="restore-history"></span>接管同一目录会继续处理待发消息。从备份恢复的提醒停止自动投递。

[示例 · 自定义渠道、可靠登记与重试](../../examples/extensions/push.md)
