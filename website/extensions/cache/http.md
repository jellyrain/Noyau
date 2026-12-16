# Cache HTTP 端点

所有请求都使用 `POST` 和 `Content-Type: application/json`。三项操作分别检查[管理操作权限](./api.md#管理操作)。无权调用时返回 403。

## 查看占用

```http
POST /api/modules/cache/stats
Content-Type: application/json

null
```

成功响应包含 `version` 和 `data`。以下 `data` 表示一个只声明了缩略图缓存的产品，当前没有容量上限。

```json
{
  "capacity": null,
  "bytes": 512,
  "categories": [{ "category": "thumbnail", "files": 1, "bytes": 512 }]
}
```

## 设置容量

```http
POST /api/modules/cache/setCapacity
Content-Type: application/json

{"bytes":1048576}
```

设置 1 MiB 上限。请求体为 `{"bytes":null}` 时取消限制。数值为负、带小数或超出安全整数范围时返回 400。成功时 `data` 为设置并淘汰后的统计。

## 清理缓存

```http
POST /api/modules/cache/clear
Content-Type: application/json

{"category":"thumbnail"}
```

传入未声明的类别返回 400。请求体为 `null` 时清理全部已声明类别。成功时 `data` 为清理后的统计。正在读取的文件仍计入占用。

[安装与接入](./index.md) · [方法与模块操作](./api.md)
