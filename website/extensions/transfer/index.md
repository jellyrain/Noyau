# 导出与导入资料 {#transfer}

用 `@rain-noyau/transfer` 把显示名称「我的应用」导出到文件，再用一个空资料目录读回来。示例生成明文包。导出敏感字段时，可以[要求口令加密](./api.md#create-transfer-module)。迁移本机托管的凭据，请参阅[在另一台设备恢复授权](../credentials/index.md#transfer)。

## 安装

在产品根目录安装 Transfer 和用于声明模型的 `extension-contract`。各包应与宿主使用同一版本。

```sh
pnpm add --save-exact @rain-noyau/transfer@0.6.0 @rain-noyau/extension-contract@0.6.0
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

## 导出到文件 {#导出一次}

运行 `node server.cjs`，打开终端打印的本机地址。在产品页面的浏览器控制台运行以下代码。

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

控制台应打印 `1`，表示导出了一条记录。`settings.export.jsonl` 保存在运行 Server 的机器上，位置由 `file` 指定。使用构建工具时，也可以[通过客户端导出](./api.md#export)。

## 在空资料目录读回

按 `Ctrl+C` 停止原来的 Server。把[快速上手](../../guide/quick-start.md)的 `server.cjs` 复制为 `import-server.cjs`，将副本中的 `join(__dirname, 'data')` 改成 `join(__dirname, 'imported-data')`。请使用尚未存放资料的新目录。`product.cjs` 中的 `file` 仍指向刚才导出的包。

```sh
node import-server.cjs
```

打开终端打印的地址，在页面控制台只复制上面的 `post()` 函数定义，再执行下面两行。

```js
console.log(await post('/api/modules/transfer/import')) // 1
console.log(await post('/api/modules/settings/read'))   // 我的应用
```

第一次导入前，`imported-data` 中没有业务记录。导入完成后，显示名称与导出时一致，原来的 `data` 目录仍保留源资料。

## 选齐业务唯一键字段 {#unique-keys}

继续使用上面的显示名称示例。在新建的样本目录中，把 `Profile`、`addExample` 中创建记录的语句和 Transfer 的 `fields` 改为以下内容。已有资料需要先[处理历史重复记录](../../guide/migration.md#unique-keys)。

```js
const Profile = defineModel('profile', { code: '', name: '' }, { unique: [['code']] })
```

```js
return profiles.get({})[0]?.$ref ?? profiles.create({ code: 'app', name: '我的应用' }).$ref
```

```js
fields: { 'settings:profile': { name: ['设置'], code: ['编号'] } },
```

启动 Server，在产品页面的控制台定义上面的 `post()`，再执行以下代码。

```js
await post('/api/modules/settings/addExample')
for (const tags of [['设置'], ['设置', '编号']]) {
  const response = await fetch('/api/modules/transfer/export', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tags }),
  })
  console.log(response.status, response.ok ? (await response.json()).data : await response.text())
}
```

第一次只选中显示名称，控制台打印 `400 缺少业务唯一键字段：settings:profile.code`。原包保持不变。第二次选齐了标记，控制台打印 `200 1`。在空目录导入后再调用 `settings.addExample`，会返回原来的 `$ref`。模型有多组键时，每一组都要选齐。

## 导入已有资料的目录

目标目录已有资料时，新格式包默认返回 HTTP 409。产品应先向用户说明替换范围，在用户确认后传入 `{ replace: true }`。

::: warning 整份替换的范围
即使包中只包含「设置」，整份替换也会移除目标资料目录内原有的其他记录、附件和未完成任务。需要保留目标内容时，请改用空资料目录。
:::

[查看导入确认和口令示例](./api.md#import) · [在最小笔记中导出并读回附件](../../examples/features.md#transfer)
