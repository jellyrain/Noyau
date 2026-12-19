# 自定义设置 API

## createSettingsModule() {#create-settings-module}

从 `@rain-noyau/core/settings` 导入。返回标识为 `settings` 的 `ProductModule`，在两端共用的产品入口中注册一次。

```ts
type Declaration<T> = {
  scope: 'data'
  default: T
  validate?(value: T): string | undefined
}

type Setting =
  | ({ type: 'string' } & Declaration<string>)
  | ({ type: 'number' } & Declaration<number>)
  | ({ type: 'boolean' } & Declaration<boolean>)
  | ({ type: 'credentialRef', refs: readonly string[] } & Declaration<string>)

function createSettingsModule(options: {
  settings: Readonly<Record<string, Setting>>
}): ProductModule
```

- `settings` 的键是稳定的设置名称，区分大小写。名称和凭据引用须为包含非空白字符的有效 Unicode 文本，不能含空字符。
- `scope: 'data'` 指定按资料目录保存。请求通过键选择设置，不能自行更改范围。
- `type` 指定字符串、有限数值、布尔值或凭据引用。凭据引用须在产品提供的 `refs` 中。设置模块不查询该凭据是否可用。
- `default` 是尚未保存时的返回值，也须通过类型和自定义校验。创建模块时，声明或默认值无效会抛出错误。
- `validate` 可选。同步返回 `undefined` 表示通过，返回非空错误说明表示拒绝。请使用不产生副作用的校验函数，读取已保存的值时也会校验。

## settings.get 和 settings.set

页面使用 [callOperation()](../../api/client.md#call-operation) 调用。两个操作均返回 `Promise<{ data: string | number | boolean, version: string }>`，其中 `version` 是框架版本。后台使用 [runtime.call()](../../api/module-runtime.md#module-background) 时直接得到对应的值。

| 调用 | 参数 | 成功返回的 `data` |
| --- | --- | --- |
| `callOperation('settings', 'get', { key })` | `key` 为设置名称 | 当前保存的值，未保存时返回默认值 |
| `callOperation('settings', 'set', { key, value })` | `value` 须符合该项声明 | 本次已保存的值 |

在 `managementAccess.settings` 中分别指定 `get` 和 `set` 的[调用范围](../../guide/management.md)。授权适用于该操作可访问的全部设置。未声明的键、与当前声明不符的旧值和无效写入都会被拒绝，保留原记录。

[声明与接入](./index.md) · [HTTP 端点](./http.md)
