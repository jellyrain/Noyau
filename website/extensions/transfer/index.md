# Transfer

`@rain-noyau/transfer` 让产品按选定的字段导出资料，并能从文件中读回。桌面 App 和独立 Server 可以复用同一份配置。

## 安装

在产品根目录安装 Transfer 和用于声明模型的 `extension-contract`。各包应与宿主使用同一版本。

```sh
pnpm add @rain-noyau/transfer @rain-noyau/extension-contract
```

## 接入产品入口

接着[快速上手](../../guide/quick-start.md)中的项目，将 `product.cjs` 改成下面这样。`settings` 模块可以保存一个显示名称，Transfer 通过「设置」标记导出该字段。包文件放在与 `data` 并列的位置。

```js [product.cjs]
const { join } = require('node:path')
const { defineModel } = require('@rain-noyau/extension-contract')
const { createTransferModule } = require('@rain-noyau/transfer')

const Profile = defineModel('profile', { name: '' })
const settings = {
  id: 'settings',
  models: [Profile],
  operations: {
    addExample(_, use) {
      return use(Profile).create({ name: '我的应用' }).$ref
    },
  },
}

const transfer = createTransferModule({
  product: 'hello-noyau',
  file: join(__dirname, 'settings.export.jsonl'),
  defaultTags: ['设置'],
  fields: { 'settings:profile': { name: ['设置'] } },
})

module.exports = { page: join(__dirname, 'ui'), modules: [settings, transfer] }
```

## 导出一次

重新启动宿主。在产品页面的浏览器控制台运行以下代码。第一次在空资料目录里运行，结果应为 `1`，项目根目录下会出现 `settings.export.jsonl`。

```js
async function post(path) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: 'null',
  })
  if (!response.ok) throw new Error(await response.text())
  return (await response.json()).data
}

await post('/api/modules/settings/addExample')
console.log(await post('/api/modules/transfer/export'))
```

构建工具中的前端也可以用客户端调用同一操作。[模块方法](./api.md#export) · [HTTP 端点](./http.md#export)
