# Transfer：导出与导入资料

`@rain-noyau/transfer` 让产品按选定的字段导出资料，并能从文件中读回。桌面 App 和独立 Server 可以复用同一份配置。

本页将保存一个显示名称，把它导出到文件，再用另一个空资料目录读回。示例生成明文包；导出凭据等敏感资料时，可以[要求口令加密](./api.md#create-transfer-module)。

## 安装

在产品根目录安装 Transfer 和用于声明模型的 `extension-contract`。各包应与宿主使用同一版本。

```sh
pnpm add @rain-noyau/transfer@0.1.0 @rain-noyau/extension-contract@0.1.0
```

## 接入产品入口

接着[快速上手](../../guide/quick-start.md)中的项目，将 `product.cjs` 改成下面这样。`settings` 模块可以保存一个显示名称，Transfer 通过「设置」标记导出该字段。包文件放在与 `data` 并列的位置。

本例会替换产品入口，建议使用快速上手项目的副本。在已有产品中接入时，保留自己的模块，再加入 Transfer。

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
      const profiles = use(Profile)
      return profiles.get({})[0]?.$ref ?? profiles.create({ name: '我的应用' }).$ref
    },
    read(_, use) { return use(Profile).get({})[0]?.name ?? '' },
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

`settings:profile` 由模块标识 `settings` 和模型名称 `profile` 组成。`name: ['设置']` 为字段指定导出标记，导出时选中「设置」就会包含这个字段。

## 导出到文件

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

文件写在运行 Server 或桌面 App 的机器上。浏览器收到的是记录数，文件位于产品入口配置的 `file` 路径。

## 在空资料目录读回

先停止原来的 Server。在产品根目录新建 `import-server.cjs`，让同一产品使用空的 `imported-data` 目录。`product.cjs` 中的 `file` 仍指向刚才导出的包。

```js [import-server.cjs]
const { join } = require('node:path')
const { serve } = require('@rain-noyau/server')
const product = require('./product.cjs')

serve(product, join(__dirname, 'imported-data')).then(server => {
  let closing
  const stop = () => { closing ??= server.close() }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  console.log(server.url)
}).catch(error => {
  console.error(error)
  process.exitCode = 1
})
```

```sh
node import-server.cjs
```

打开终端打印的地址，在页面控制台重新定义上面的 `post()`，然后执行：

```js
console.log(await post('/api/modules/transfer/import')) // 1
console.log(await post('/api/modules/settings/read'))   // 我的应用
```

第一次导入前，`imported-data` 中没有业务记录。导入完成后，显示名称与导出时一致，原来的 `data` 目录仍保留源资料。

## 导入已有资料的目录

目标目录已有资料时，新格式包默认返回 HTTP 409。产品应先向用户说明替换范围，在用户确认后传入 `{ replace: true }`。

::: warning 整份替换的范围
即使包中只包含「设置」，整份替换也会移除目标资料目录内原有的其他记录、附件和未完成任务。需要保留目标内容时，请改用空资料目录。
:::

[查看导入确认和口令示例](./api.md#import) · [在最小笔记中导出并读回附件](../../examples/notes.md#transfer)
