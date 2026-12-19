# 自定义设置

要让用户在桌面 App 选好列表排序，第二天用独立 Server 打开同一份资料时沿用这个选择，可以把排序声明为**随资料设置**。换到另一份资料时，用户可以选择不同的排序。

## 在产品入口声明设置

在产品目录中将 `@rain-noyau/core` 加入运行依赖，版本与两端保持一致。使用包含 `/settings` 入口的版本。只需要原有读写功能时，可以跳过这一步。

```sh
pnpm add --save-exact @rain-noyau/core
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

## 允许页面读写

`settings.get` 和 `settings.set` 默认只允许后台调用。要允许本机读写并让获准的局域网访客只读，在产品入口中设置 `managementAccess: { settings: { get: 'guest', set: 'local' } }`。[了解各入口的权限](../../guide/management.md)

```js
import { callOperation } from '@rain-noyau/extension-contract/client'

const { data } = await callOperation('settings', 'get', { key: 'sort' })
console.log(data)
await callOperation('settings', 'set', { key: 'sort', value: 'title' })
```

从本机页面保存成功后，再次读取会得到 `title`。如果收到 HTTP 400，先按提示修正输入，原值仍可用。连接中断时先读回当前值，核对保存是否生效。

## 只保存凭据引用

需要让用户选择账号时，将设置声明为 `{ scope: 'data', type: 'credentialRef', refs: ['personal', 'work'], default: 'personal' }`。只接受这两个引用，读取时也只得到引用。凭据原文由后台通过[凭据模块](../credentials/index.md)取得。请勿将原文写入普通字符串、默认值、引用列表或校验提示。

设置模块只读写产品声明的项。[执行计划](../tasks/index.md)、[主题选择](../theme/index.md)和[推送目标](../push/index.md)继续使用各自的操作。

[示例 · 换端后沿用列表排序](../../examples/extensions/settings.md) · [API 参考](./api.md) · [HTTP 端点](./http.md)
