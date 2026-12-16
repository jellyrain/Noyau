# 渠道配置与回执

## createOneBotChannel()

```ts
import type { PushChannel } from '@rain-noyau/push'

interface OneBotOptions {
  baseUrl: string
  token?: string
  credentialRefs?: readonly string[]
  timeoutMs?: number
}

function createOneBotChannel(options: OneBotOptions): PushChannel
```

返回渠道标识为 `qq-onebot` 的实现，传入 `createPushModule([channel])` 即可注册。

| 参数 | 说明 |
| --- | --- |
| `baseUrl` | HTTP 或 HTTPS 服务地址，可含反向代理路径前缀，如 `https://bot.example.org/onebot`。缺少有效地址时，可用性检查返回原因。 |
| `token` | 服务启用鉴权时填写。实现包通过 `Authorization: Bearer …` 发送。 |
| `credentialRefs` | 允许本渠道使用的凭据引用列表。需开启[渠道管理](../push/api.md#managed)并在配置中指定其中一个引用。与固定的 `token` 同时提供会抛出错误。 |
| `timeoutMs` | 等待完整回执的毫秒数，默认 10000。支持 1 至 2147483647 的整数，超出范围抛出 `RangeError`。 |

## 连接测试与目标校验

OneBot 只接受下表中单个目标字段。即使未开启[渠道管理](../push/api.md#managed)，登记带有多余字段的可靠推送也会撤销本次保存。比较目标时，数字和同值的十进制字符串视作同一号码，发送和保存时沿用原写法。用同一去重键分别向 `{ user_id: '123' }` 和 `{ user_id: 123 }` 登记同文提醒，返回同一编号，好友只收到一条。保存配置时不会访问服务。服务地址和超时由产品传入 `createOneBotChannel()`。使用凭据引用时，本次连接测试和每次投递都从当前端取得 token，配置只保存引用。

`testPushConnection({ channel: 'qq-onebot' })` 向相同服务 POST `get_status`，遵守同样的鉴权和超时设置，不跟随重定向。服务同步返回成功、`good` 为 `true` 且 `online` 没有报告离线时，返回 `{ available: true }`。失败时返回 `{ available: false, reason }`。这个结果不能证明机器人能向某个群发送消息，请另行使用 `sendTestPush()` 并在群中核对。[OneBot 运行状态](https://github.com/botuniverse/onebot-11/blob/master/api/public.md#get_status-获取运行状态)

## sendPush() 的目标与结果

消息使用纯文本。每次发送选一种目标，编号可用正安全整数或正十进制整数字符串。

| `target` | POST 动作 | JSON 目标字段 |
| --- | --- | --- |
| `{ user_id: '123456789' }` | `send_private_msg` | `user_id` |
| `{ group_id: '987654321' }` | `send_group_msg` | `group_id` |

| `record.result.status` | 判断依据 | 可核对的值 |
| --- | --- | --- |
| `accepted` | HTTP 200，OneBot 返回 `status: "ok"`、`retcode: 0` 和有效的 `data.message_id` | `receipt` 为消息编号的字符串。实际到达情况在目标会话中核对。 |
| `failed` | 鉴权拒绝、服务明确报告失败，或目标无效 | `reason` 说明拒绝原因或返回码。 |
| `unconfirmed` | 异步受理、缺编号、回执不完整、请求发出后超时或断线 | `reason` 说明结果待确认。 |
| `unavailable` | 即时发送时，当前端的服务地址或 token 格式无效，或缺少凭据 | `reason` 说明需要的配置。 |

用 `listPushRecords()` 可在接管同一资料目录后读取记录。即时发送只尝试一次。使用可靠推送时，接管后可继续处理缺凭据等原因保留的待发消息。OneBot 不声明按提醒编号去重，回执丢失后不会自动重发。[推送调用方法](../push/api.md) · [OneBot v11 HTTP 协议](https://github.com/botuniverse/onebot-11/blob/master/communication/http.md) · [OneBot 公开 API](https://github.com/botuniverse/onebot-11/blob/master/api/public.md)
