# Cache HTTP 端点

所有请求都使用 `POST` 和 `Content-Type: application/json`。三项操作分别检查[管理操作权限](./api.md#管理操作)。无权调用时返回 403。

## 查看占用

`POST /api/modules/cache/stats` 发送 `null`，响应的 `data` 包含以下字段。

| 字段 | 类型与含义 |
| --- | --- |
| `capacity` | 字节上限，`null` 表示不限 |
| `bytes` | 已使用的总字节数 |
| `categories` | 分类统计数组，每项包含 `category`、文件数 `files` 和字节数 `bytes` |

## 设置容量

`POST /api/modules/cache/setCapacity` 发送 `{ bytes: number | null }`，`null` 取消限制。数值为负、带小数或超出安全整数范围时返回 400。成功时 `data` 为设置并淘汰后的统计。

## 清理缓存

`POST /api/modules/cache/clear` 发送 `{ category: string }`。传入未声明的类别返回 400。请求体为 `null` 时清理全部已声明类别。成功时 `data` 为清理后的统计。正在读取的文件仍计入占用。

[安装与接入](./index.md) · [方法与模块操作](./api.md)
