# 自定义设置 API

## createSettingsModule() {#create-settings-module}

从 `@rain-noyau/core/settings` 导入。返回标识为 `settings` 的 `ProductModule`，在两端共用的产品入口中注册一次。

```ts
type Declaration<T> = {
  scope: 'data' | 'local' | 'desktop' | 'server'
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
  local?: { product: string, directory: string }
}): SettingsModule
```

- `settings` 的键是稳定的设置名称，区分大小写。名称和凭据引用须为包含非空白字符的有效 Unicode 文本，不能含空字符。
- `scope` 决定设置归属。仅使用 `data` 时可以省略 `local`。
- `local.product` 是两端共用的稳定产品标识。不同产品使用不同的标识。
- `local.directory` 是本机设置目录。建议使用当前系统用户私有目录下的绝对路径。不得位于资料目录、产品页面或验证前端内。产品标识与目录均须为有效的非空白文本。
- `type` 指定字符串、有限数值、布尔值或凭据引用。凭据引用须在产品提供的 `refs` 中。设置模块不查询该凭据是否可用。
- `default` 是尚未保存时的返回值，也须通过类型和自定义校验。创建模块时，声明或默认值无效会抛出错误。
- `validate` 可选。同步返回 `undefined` 表示通过，返回非空错误说明表示拒绝。请使用不产生副作用的校验函数，读取已保存的值时也会校验。

### 作用范围

| `scope` | 值保存在何处 | 可读写的运行端 |
| --- | --- | --- |
| `'data'` | 当前资料目录 | 两端 |
| `'local'` | 当前机器、系统用户和产品共用的本机设置 | 两端 |
| `'desktop'` | 同一本机范围内的桌面设置 | 仅桌面 App |
| `'server'` | 同一本机范围内的 Server 设置 | 仅独立 Server |

本机设置按主机名、系统用户信息和产品标识区分。更换主机名、系统账户、用户主目录、产品标识或本机设置目录后，读取新范围内的值。不要在多台机器间同步本机目录。切换资料目录、接管同一份资料或复制资料不会覆盖本机值。

同名设置改用另一范围后，不会自动复制旧值。多个运行实例打开不同资料、同时保存本机设置时，各项单独写入。同一项以最后提交的值为准。

## settings.readLocal() {#read-local}

返回的 `SettingsModule` 扩展了 `ProductModule`。在产品启动代码中调用它的 `readLocal()`，可以在打开资料目录前取得监听端口或窗口尺寸。[查看双端启动示例](../../examples/extensions/settings.md#startup)

```ts
interface SettingsModule extends ProductModule {
  readLocal(key: string, context: {
    host: 'desktop' | 'server'
    directory: string
    page: string
    verificationPage?: string
  }): string | number | boolean
}
```

- `key` 是本机设置名称。允许读取 `local` 和当前运行端对应的设置。
- `context.host` 是即将启动的运行端。`directory` 是准备打开的**资料目录**，`page` 和可选的 `verificationPage` 与产品入口一致。这些路径用于检查本机设置目录的位置。
- 同步返回保存的值，未设置时返回默认值。键未声明、读取随资料设置、运行端不匹配、旧值校验失败或本机目录不可用时抛出错误。

此方法仅供可信的产品启动代码调用，没有对应的 HTTP 端点。不要把页面提供的运行端或路径传给它。

## settings.get 和 settings.set

页面使用 [callOperation()](../../api/client.md#call-operation) 调用。两个操作均返回 `Promise<{ data: string | number | boolean, version: string }>`，其中 `version` 是框架版本。后台使用 [runtime.call()](../../api/module-runtime.md#module-background) 时直接得到对应的值。

| 调用 | 参数 | 成功返回的 `data` |
| --- | --- | --- |
| `callOperation('settings', 'get', { key })` | `key` 为设置名称 | 当前保存的值，未保存时返回默认值 |
| `callOperation('settings', 'set', { key, value })` | `value` 须符合该项声明 | 本次已保存的值 |

在 `managementAccess.settings` 中分别指定 `get` 和 `set` 的[调用范围](../../guide/management.md)，默认都只供后台使用。授权适用于当前运行端可访问的全部设置。运行端由[宿主](../../api/module-runtime.md#module-actions)指定，页面不能通过请求选择运行端、目录、产品或系统用户。

未声明的键、其他运行端专用的设置、与当前声明不符的旧值和无效写入都会被拒绝，保留原记录。本机设置不可用时，检查目录权限后再试。不会改从资料目录读写该项。

[声明与接入](./index.md) · [HTTP 端点](./http.md)
