# 自定义设置

用户在桌面 App 选好列表排序，第二天用独立 Server 接管同一份资料时，希望沿用这个选择。代理则可以留在本机，换一份资料也能继续用。给每项设置声明 `scope`，两端就能用相同的操作读写各自适用的值。

## 在产品入口声明设置

在产品目录中将 `@rain-noyau/core` 加入运行依赖，版本与两端保持一致。使用包含 `/settings` 入口的版本。只需要原有读写功能时，可以跳过这一步。

```sh
pnpm add --save-exact @rain-noyau/core@0.8.0
```

从 `@rain-noyau/core/settings` 导入 `createSettingsModule`，将返回值放入[产品入口](../../guide/product-entry.md)的 `modules`。

```js
const { createSettingsModule } = require('@rain-noyau/core/settings')

const settings = createSettingsModule({
  settings: {
    sort: {
      scope: 'data',
      type: 'string',
      default: 'updated',
      validate: value => ['title', 'updated'].includes(value) ? undefined : '请选择标题或更新时间',
    },
  },
})
```

`scope: 'data'` 让选择跟随资料目录。用户从未保存过排序时，读取 `sort` 会得到 `updated`。提交的值先通过类型检查，再交给 `validate`。校验通过时返回 `undefined`，否则返回能帮助用户修正输入的原因。

## 让代理留在本机

要在同一台机器上跨资料目录共用代理，在 `createSettingsModule()` 中添加 `local`。为产品选择一个稳定的标识，两端都使用同一个本机目录。

```js
const { homedir } = require('node:os')
const { join } = require('node:path')

const settings = createSettingsModule({
  local: { product: 'reader', directory: join(homedir(), '.noyau', 'settings') },
  settings: {
    proxy: { scope: 'local', type: 'string', default: 'direct' },
    width: { scope: 'desktop', type: 'number', default: 960 },
    port: { scope: 'server', type: 'number', default: 3210 },
  },
})
```

同一系统用户在这台机器上打开产品的另一份资料时，仍能读到保存的代理。桌面 App 还能读写窗口宽度 `width`，独立 Server 能读写端口 `port`。换机后，接管端使用自己的本机值。若从未设置，读取代理会得到 `direct`。

请选择当前系统用户专用、不会随资料移动或跨机器同步的目录，放在所有资料目录、产品页面和验证前端之外。

在启动脚本中调用 [settings.readLocal()](./api.md#read-local)，将读到的端口传给 `serve()`，将窗口宽度传给 `runDesktop()`。这样用户保存新值后，下次启动就能用上。[查看启动脚本](../../examples/extensions/settings.md#startup)

## 允许页面读写

`settings.get` 和 `settings.set` 默认只允许后台调用。要允许本机页面读写，在产品入口中设置 `managementAccess: { settings: { get: 'local', set: 'local' } }`。如果将 `get` 改为 `'guest'`，获准的局域网访客也能读取独立 Server 上适用的全部设置，包括本机代理和端口。[了解各入口的权限](../../guide/management.md)

```js
import { callOperation } from '@rain-noyau/extension-contract/client'

const { data } = await callOperation('settings', 'get', { key: 'sort' })
console.log(data)
await callOperation('settings', 'set', { key: 'sort', value: 'title' })
```

从本机页面保存成功后，再次读取会得到 `title`。如果收到 HTTP 400，先按提示修正输入，原值仍可用。连接中断时先读回当前值，核对保存是否生效。

## 迁移旧版排序 {#migration}

假设新版把按标题排序的值从 `title` 改成 `name`。在产品入口中替换原来的设置模块，保留排序的键和范围。

```js
const settings = createSettingsModule({
  settings: {
    sort: {
      scope: 'data',
      type: 'string',
      default: 'updated',
      version: 2,
      migrate(value) {
        return value === 'title' ? 'name' : value
      },
      validate: value => ['name', 'updated'].includes(value) ? undefined : '请选择标题或更新时间',
    },
  },
})
```

重新打开原资料后，调用 `callOperation('settings', 'get', { key: 'sort' })`。如果之前保存了 `title`，这次会得到 `name`，再次启动时直接读到 `name`。新资料仍使用默认值 `updated`。

原来未指定版本的值按第 1 版处理。首次读取时，框架先转换旧值，再按当前声明校验并保存。如果把 `'name'` 写错成 `'names'`，会收到 `400 sort：请选择标题或更新时间`。修正转换函数后重开，仍可从旧值重新迁移。本机设置也遵循这条规则，启动前的 `readLocal()` 迁移失败时会直接抛出错误。

## 只恢复一个范围的默认值 {#reset}

要让本机用户恢复排序，同时保留代理和端口，可在产品入口中为 `resetData` 单独授权。

```js
const managementAccess = {
  settings: { get: 'local', set: 'local', resetData: 'local' },
}
```

在本机页面调用以下操作。

```js
const { data: removed } = await callOperation('settings', 'resetData')
console.log(removed)
console.log((await callOperation('settings', 'get', { key: 'sort' })).data)
```

如果这份资料只保存过排序，会先打印 `1`，再打印 `updated`。重置移除当前范围内已声明的保存值，以后修改默认值也能生效。凭据库、执行计划、主题选择和推送目标保持原样。

要恢复代理、桌面窗口或 Server 端口，分别授权并调用 [`resetLocal`、`resetDesktop` 或 `resetServer`](./api.md#reset)。这些本机设置会影响同一机器、系统用户和产品打开的所有资料。示例中的窗口宽度和端口在下次启动时生效。

## 只保存凭据引用

需要让用户选择账号时，将设置声明为 `{ scope: 'data', type: 'credentialRef', refs: ['personal', 'work'], default: 'personal' }`。只接受这两个引用，读取时也只得到引用。凭据原文由后台通过[凭据模块](../credentials/index.md)取得。请勿将原文写入普通字符串、默认值、引用列表或校验提示。

设置模块只读写产品声明的项。[执行计划](../tasks/index.md)、[主题选择](../theme/index.md)和[推送目标](../push/index.md)继续使用各自的操作。

[示例 · 换端后沿用列表排序](../../examples/extensions/settings.md) · [API 参考](./api.md) · [HTTP 端点](./http.md)
