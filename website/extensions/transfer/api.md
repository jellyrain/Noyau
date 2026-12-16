# Transfer 方法与模块操作

从 `@rain-noyau/transfer` 导入 `createTransferModule()`，把返回的模块注册到产品入口即可调用。桌面 App 和独立 Server 共用这份声明。

## createTransferModule() {#create-transfer-module}

```ts
import type { ProductModule, SnapshotRecord } from '@rain-noyau/extension-contract'

type FieldTags = readonly string[] | ((record: SnapshotRecord) => readonly string[])

function createTransferModule(options: {
  product: string
  file: string
  defaultTags: readonly string[]
  credentials?: boolean
  confirmImport?: boolean
  dataVersion?: number
  requireEncryption?: (tags: readonly string[]) => boolean
  fields: Readonly<Record<string, Readonly<Record<string, FieldTags>>>>
}): ProductModule
```

| 参数 | 用途 |
| --- | --- |
| `product` | 写入包的产品标识。同一产品的两个运行端使用相同值。 |
| `file` | 宿主机器上供导出和导入使用的文件路径。选择资料目录外的专用文件，父目录须已存在。 |
| `defaultTags` | 未传标记时使用的默认选择。 |
| `credentials` | 设为 `true` 时须注册 [Credentials](../credentials/api.md)。此时 `exportCredentials` 与 `import` 都是[独立授权的管理操作](../../api/product-entry.md#management-access)，默认仅后台可用。省略时使用原有导入方式，只接受不含托管凭据的包。 |
| `confirmImport` | 设为 `true` 时，`preview`、`cancelImport`、`import` 分别按管理操作授权。即使导入空目录也须先预览。默认沿用原导入方式。 |
| `dataVersion` | 产品资料版本，须为正的安全整数，默认为 `1`。导入时与包中的资料版本核对。 |
| `requireEncryption` | 接收本次选择的标记，返回 `true` 时必须提供非空口令。省略时由调用方选择是否加密。 |
| `fields` | 按 `模块标识:模型名称` 列出字段及其导出标记。每个字段可使用固定标记，也可根据当前快照记录的 `model`、`ref`、`fields` 返回标记。 |

下面的模块把笔记和渠道地址列入默认导出。同时勾选「设置」和「凭据」时，每条渠道记录的 `key` 只收一次。产品可以根据业务条件跳过某些记录，例如仅给已归档笔记的正文字段打标。

```ts
import { join } from 'node:path'
import { createTransferModule } from '@rain-noyau/transfer'

const transfer = createTransferModule({
  product: 'my-notes',
  file: join(process.cwd(), 'my-notes.export.jsonl'),
  defaultTags: ['笔记', '设置'],
  requireEncryption: tags => tags.includes('设置') || tags.includes('凭据'),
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

将 `transfer` 与声明了上述模型的业务模块一起放入 `modules`。返回的模块标识为 `transfer`，默认提供 `export` 和 `import`。

## export {#export}

```ts
import { callOperation } from '@rain-noyau/extension-contract/client'

async function exportSettings(passphrase: string) {
  const { data: count } = await callOperation<number>('transfer', 'export', {
    tags: ['设置', '凭据'],
    passphrase,
  })
  return count
}
```

第三个参数接受 `{ tags?: string[], passphrase?: string }` 或标记数组。省略标记或传 `null` 使用默认选择，传 `[]` 生成零条记录的包。字段命中任一所选标记即收录一次。未声明标记的字段会跳过。一条记录的所有字段均未命中时，整条记录跳过。返回值 `data` 是包内对象的数量。

对每条命中标记的记录，`export` 和 `exportCredentials` 都会检查是否选齐[各组业务唯一键字段](./index.md#unique-keys)。漏选时返回 HTTP 400，消息按 `模块标识:模型名称.字段名` 列出缺失项。不会自动带出未选字段，也不会替换已有导出包。

接入 [Attachments](../attachments/api.md) 后，给业务记录的附件引用字段打标即可。Transfer 只收录命中标记的字段引用的原件，跳过 `null` 与空列表。相同摘要的原件只写入一次，保留引用列表的顺序与重复项。返回的对象数包含去重后的原件，例如两条笔记共用一张原图时返回 `3`。[在两端试一试](./index.md#attachments)

不能直接给 `attachments:original` 指定导出标记。必需原件缺失或摘要与内容不符时，导出失败并保留旧包。普通包、加密包与带凭据的包使用同一套附件筛选规则。

产品页面负责收集口令。传入非空口令时，框架用 scrypt 派生密钥，再用 AES-256-GCM 加密整包。每次导出使用新的随机盐和 IV。口令只用于本次操作。忘记口令时，可以打开原资料，用新口令重新导出。省略口令且产品允许明文时，生成带 SHA-256 校验值的 JSON Lines 文件。

导出的字段来自同一个已提交版本。完整写入临时文件后，模块才替换指定路径上的旧包。

## exportCredentials {#export-credentials}

注册 `credentials` 并在 Transfer 选项中设置 `credentials: true` 后可用。请分别为 `credentials.list`、`transfer.exportCredentials` 和 `transfer.import` 授权。[完整示例](../credentials/index.md#transfer)

```ts
import { callOperation } from '@rain-noyau/extension-contract/client'

async function exportSelected(credentials: string[], passphrase: string) {
  const { data } = await callOperation<number>('transfer', 'exportCredentials', {
    tags: ['设置'], credentials, passphrase,
  })
  return data
}
```

第三个参数为 `{ credentials: string[], passphrase: string, tags?: string[] }`。用 [credentials.list](../credentials/api.md) 显示已登记引用的状态。用户选中至少一个 `exportable: true` 的引用后传入 `credentials` 数组。重复、未登记、不可用、由外部来源提供或产品未允许导出的引用都会导致整次导出失败。不要传凭据内容。

`passphrase` 须含非空白字符。带凭据的包始终使用整包加密。导出标记仍按 `export` 的规则筛选资料记录，返回的 `data` 只统计这些记录。凭据单独按显式选择收录，即使传入 `tags: []`，也能迁移所选凭据并在目标端登记引用。普通 `export` 的访问权限保持不变，不接受 `credentials` 参数。

## preview {#preview}

启用 `confirmImport: true` 后可用。请通过 [managementAccess](../../api/product-entry.md#management-access) 分别授权 `preview`、`cancelImport` 和 `import`。在桌面 App 中选择文件，在独立 Server 中读取产品指定的 `file`。页面不能传入宿主路径。

```ts
type Contents = {
  records: number
  models: Record<string, number>
  attachments: number
}
type Preview = {
  token: string
  encrypted: boolean
  credentials: { included: string[], referencesOnly: string[] }
  incoming: Contents
  removed: Contents & { files: string[] }
  skipped: { tasks: string[], messages: string[] }
  rescheduledPlans: string[]
}
```

`callOperation<Preview | null>('transfer', 'preview', options)` 的第三个参数是可选的 `{ passphrase?: string }`。加密包须提供非空字符串口令。取消桌面文件选择时 `data` 为 `null`，否则为以下预览。

| 字段 | 含义 |
| --- | --- |
| `token` | 本次预览的一次性标识。每个会话只保留最后一次预览。取消、尝试确认或结束会话后失效。 |
| `encrypted` | 整包是否已加密。 |
| `credentials` | `included` 列出将迁移并替换同名本机值的引用，`referencesOnly` 列出凭据模型中只带引用的项。均不含凭据值。后者可用 [credentials.status](../credentials/api.md) 单独核对。 |
| `incoming` | 包中的记录总数、各模型数量，以及单列的原件数。原件不计入 `records` 和 `models`。 |
| `removed` | 整份替换清除的原记录和原件，含未选中或已停用模块的资料。`files` 列出会一起移除的其他顶层文件和目录名。 |
| `skipped` | 使用任务与推送历史字段时，列出不会重跑的等待中及运行中任务标识、不会重发的待发及结果待确认提醒编号。原先处于执行中的工作仍需人工核对。 |
| `rescheduledPlans` | 将从下一个未来时刻开始的已启用计划标识。恢复前到期的触发不会补跑。 |

预览检查包格式、产品、资料版本、口令和完整性。确认时还会在暂存资料中检查业务唯一键、必需附件及目标凭据库。请使用资料目录外的包文件。旧格式 1 须先导入空目录并重新导出。

## cancelImport {#cancel-import}

传入 `{ token: string }` 取消本次预览，成功时 `data` 为 `null`。取消不会中断原有计划和发送。

## import {#import}

启用 `confirmImport` 后，授权页面传入 `{ token: string, passphrase?: string }`。加密包确认时须再次传入口令。成功时 `data` 为导入对象数，包含去重的原件。确认会等待后台工作收尾，请通过页面请求发起。后台函数内不能等待自己停止。

```ts
import { callOperation } from '@rain-noyau/extension-contract/client'

async function restore(passphrase?: string) {
  const { data } = await callOperation<Preview | null>('transfer', 'preview', { passphrase })
  if (!data) return
  const { token, ...impact } = data
  if (!window.confirm('整份替换将移除原目录内全部内容。\n' + JSON.stringify(impact, null, 2))) {
    await callOperation('transfer', 'cancelImport', { token })
    return
  }
  return (await callOperation<number>('transfer', 'import', { token, passphrase })).data
}
```

预览后目标资料或包文件发生变化时，原确认失效。请重新预览，将变化展示给用户。`replace: true` 不能跳过检查。[运行示例](./index.md#导入已有资料的目录)

### 未启用预览的产品

```ts
import { callOperation, OperationError } from '@rain-noyau/extension-contract/client'

async function importFile(passphrase?: string) {
  const options: { passphrase?: string } = {}
  if (passphrase) options.passphrase = passphrase
  try {
    return (await callOperation<number>('transfer', 'import', options)).data
  } catch (error) {
    if (!(error instanceof OperationError) || error.status !== 409) throw error
    if (!window.confirm('整份替换资料目录？旧设置、附件和未完成任务都将移除。')) return
    return (await callOperation<number>('transfer', 'import', { ...options, replace: true })).data
  }
}
```

第三个参数接受 `{ passphrase?: string, replace?: boolean }`。导入明文包时可以省略口令，加密包需要导出时的口令。模块从目标端配置的 `file` 读取包，检查完整性、产品标识、资料版本、对象引用和字段。旧格式 1 的明文包按资料版本 1 读取，沿用该格式的结构与记录数校验。返回值 `data` 是已导入的对象数量。对象沿用原来的 `$ref`。导入时按目标模型检查业务唯一键，缺少键字段或有重复键时返回 HTTP 400。传入 `replace: true` 仍会拒绝此类资料错误，原目录保持可用。其他未导出字段使用目标模型的默认值。

含附件的包须在目标端也注册附件模块，并声明相同的引用字段。恢复时核对包内引用和原件的 SHA-256 摘要。缺少必需原件、内容损坏或存在未引用的原件时，整次导入失败。原资料和原件仍可使用。导入成功的对象数包含原件。

未启用预览和凭据迁移时，导入空目录沿用普通操作的权限。整份替换默认仅供后台调用。给产品入口添加 `managementAccess: { transfer: { import: 'local' } }` 后，桌面 App 和本机入口可传入 `replace: true`，其他入口收到 HTTP 403。

新格式包导入非空目标时默认返回 HTTP 409。产品应说明未完成任务和旧资料的去向，在用户确认后传入 `replace: true`。即使只导入「笔记」，旧目录中的设置、附件、任务状态及其他文件也随之移除。普通包不会改变目录外的凭据库。

恢复带凭据的加密包需要导出时的口令和目标端可用的本机凭据库。目标端用自己的密钥重新加密选中项，同名本机值会被替换，其余本机值保持不变。即使目标资料目录为空，也要先确认目标凭据库适合接收该包。密钥不可用、口令错误或包损坏时，已有资料和可用凭据保留。

整份替换需要使用专用资料目录。请将产品页面和验证页面的构建文件放在该目录外，让两端在替换后仍能加载页面。

旧格式包没有整包校验值，仅可导入空资料目录。要用旧包替换已有资料，先将它导入空目录，核对读回的内容，再从该目录重新导出新格式包。

口令错误、包损坏、产品不符或资料版本不受支持时，原资料仍可使用。替换期间强制退出后，用任一端重新打开同一资料目录，核心会先完成恢复，产品只会读到完整的旧资料或新资料。

[在笔记示例中导出并读回附件](../../examples/features.md#transfer)
