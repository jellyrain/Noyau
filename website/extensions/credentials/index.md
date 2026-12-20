# 凭据存储与迁移

使用引用读取凭据。业务设置只保存引用，本机库或外部来源负责提供凭据值。

[createCredentialsModule 参数与返回值](./api.md) · [HTTP 端点](./http.md)

## 安装 {#安装}

```sh
pnpm add --save-exact @rain-noyau/credentials@0.8.0
```

## 注册模块 {#接入自己的产品}

从 `@rain-noyau/credentials` 导入 `createCredentialsModule`。将返回的模块加入[产品入口](../../guide/product-entry.md)的 `modules`。

`createCredentialsModule(options)` 支持两种来源。

| 配置 | 作用 |
| --- | --- |
| `local.directory` | 本机凭据库专用绝对路径，放在资料目录和页面目录之外 |
| `local.key()` | 返回产品保管的 32 字节密钥，共用凭据库的两端需使用同一密钥 |
| `external(ref)` | 没有本机值或本机库不可用时按引用取值，也可单独使用 |

## 查询与管理

`credentials.status(ref)` 查询状态，`credentials.resolve(ref)` 供运行端取值。页面的 `set`、`remove`、`status` 和 `list` 需按[操作权限](../../guide/management.md)授权。撤销本机值不会删除引用，外部来源仍可能提供值。

## 迁移授权 {#transfer}

`exportable` 默认是空列表。仅允许迁移列入其中且当前可用的本机凭据。给 [Transfer](../transfer/api.md#export-credentials) 开启 `credentials`，再由用户选择引用并提供口令。普通备份只携带引用。

[示例 · 两端使用凭据与跨设备恢复](../../examples/extensions/credentials.md)
