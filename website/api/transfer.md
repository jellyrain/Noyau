# 手动导出与导入

从 `@rain-noyau/transfer` 导入 `createTransferModule()`，把返回的模块注册到产品入口即可调用。桌面 App 和独立 Server 共用这份声明。

## createTransferModule() {#create-transfer-module}

```ts
import type { ProductModule, SnapshotRecord } from '@rain-noyau/extension-contract'

type FieldTags = readonly string[] | ((record: SnapshotRecord) => readonly string[])

function createTransferModule(options: {
  product: string
  file: string
  defaultTags: readonly string[]
  fields: Readonly<Record<string, Readonly<Record<string, FieldTags>>>>
}): ProductModule
```

| 参数 | 用途 |
| --- | --- |
| `product` | 写入包的产品标识。同一产品的两个运行端使用相同值。 |
| `file` | 宿主机器上供导出和导入使用的文件路径。选择资料目录外的专用文件，父目录须已存在。 |
| `defaultTags` | 未传标记时使用的默认选择。 |
| `fields` | 按 `模块标识:模型名称` 列出字段及其导出标记。每个字段可使用固定标记，也可根据当前快照记录的 `model`、`ref`、`fields` 返回标记。 |

下面的模块把笔记和渠道地址列入默认导出。同时勾选「设置」和「凭据」时，每条渠道记录的 `key` 只收一次。产品可以根据业务条件跳过某些记录，例如仅给已归档笔记的正文字段打标。

```ts
import { join } from 'node:path'
import { createTransferModule } from '@rain-noyau/transfer'

const transfer = createTransferModule({
  product: 'my-notes',
  file: join(process.cwd(), 'my-notes.export.jsonl'),
  defaultTags: ['笔记', '设置'],
  fields: {
    'notes:note': {
      title: ['笔记'],
      body: record => record.fields.archived ? ['笔记'] : [],
    },
    'reminders:channel': {
      address: ['设置'],
      key: ['设置', '凭据'],
    },
  },
})
```

将 `transfer` 与声明了上述模型的业务模块一起放入 `modules`。返回的模块标识为 `transfer`，提供以下两个操作。

## export {#export}

```ts
const { data: count } = await callOperation<number>('transfer', 'export', ['设置', '凭据'])
```

第三个参数为标记数组。省略或传 `null` 使用默认选择，传 `[]` 生成零条记录的包。字段命中任一所选标记即收录一次。未声明标记的字段会跳过。一条记录的所有字段均未命中时，整条记录跳过。返回值 `data` 是包内对象的数量。

导出的字段来自同一个已提交版本。完整写入临时文件后，模块才替换指定路径上的旧包。当前格式是明文 JSON Lines，每条记录独占一行。选中凭据时，能读取文件的人也能读取该凭据。

## import {#import}

```ts
const { data: count } = await callOperation<number>('transfer', 'import')
```

在打开空资料目录的运行端调用。模块读取目标端配置的 `file`，检查产品标识、包格式、对象引用与字段，并在一次事务中导入。返回值 `data` 是已导入的对象数量。对象沿用原来的 `$ref`，未导出的字段使用目标模型的默认值。资料目录已有记录或其他文件时，操作会停止；同一包内任一记录写入失败，整次导入回滚。

[在笔记示例中导出并读回附件](../examples/notes.md#transfer)
