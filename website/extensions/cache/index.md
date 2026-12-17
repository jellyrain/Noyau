# 缓存容量与清理

按类别保存可重新生成的文件，限制总容量或手动清理。

[createCacheModule 参数与返回值](./api.md) · [HTTP 端点](./http.md)

## 安装 {#安装}

```sh
pnpm add --save-exact @rain-noyau/cache@0.7.1
```

## 注册模块 {#接入自己的产品}

从 `@rain-noyau/cache` 导入 `createCacheModule`。将返回的模块加入[产品入口](../../guide/product-entry.md)的 `modules`。

`createCacheModule(categories)` 声明允许清理的类别。名称区分大小写。移除声明会保留原内容，恢复声明后才能再次使用或清理。

## 读取缓存

在模块动作或后台工作中调用 `cache.withFile`。同一类别和键的并发请求共享生成结果。未命中时由 `build` 返回字节或 `null`，命中后 `read` 取得独立副本。原件或生成规则改变时应更换键。

## 管理操作

| 操作 | 用途 |
| --- | --- |
| `stats` | 读取按类别统计的占用和总容量 |
| `setCapacity` | 以字节设置上限，`null` 恢复默认的无上限状态 |
| `clear` | 清理指定类别，省略输入时清理所有已声明类别 |

容量不足时优先淘汰最久未使用的文件。正在读取的文件会被跳过。业务记录和[附件原件](../attachments/index.md)应单独存放。

[示例 · 清理和重建相册缩略图](../../examples/extensions/cache.md)
