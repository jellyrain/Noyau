# Transfer 方法与模块操作

从 `@rain-noyau/transfer` 导入 `createTransferModule()`，把返回的模块注册到产品入口即可调用。桌面 App 和独立 Server 共用这份声明。

## createTransferModule() {#create-transfer-module}

```ts
import type { ProductModule, SnapshotRecord } from '@rain-noyau/extension-contract'

type FieldTags = readonly string[] | ((record: SnapshotRecord) => readonly string[])
type FieldSelection = Readonly<Record<string, readonly string[]>>

interface ExportConversionStep {
  required: FieldSelection
  convert(records: SnapshotRecord[]): SnapshotRecord[]
}

function createTransferModule(options: {
  product: string
  file: string
  defaultTags: readonly string[]
  credentials?: boolean
  confirmImport?: boolean
  dataVersion?: number
  conversion?: {
    steps: Readonly<Record<number, ExportConversionStep>>
    previewFields: FieldSelection
  }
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
| `conversion` | 预览和确认恢复旧资料版本的包时使用的[转换步骤和展示字段](#conversion)。需要 `confirmImport: true`。 |
| `requireEncryption` | 接收本次选择的标记，返回 `true` 时必须提供非空口令。省略时由调用方选择是否加密。 |
| `fields` | 按 `模块标识:模型名称` 列出字段及其导出标记。每个字段可使用固定标记，也可根据当前快照记录的 `model`、`ref`、`fields` 返回标记。 |

将 `transfer` 与声明了导出模型的业务模块一起放入 `modules`。返回的模块标识为 `transfer`，默认提供 `export` 和 `import`。

### conversion {#conversion}

包内的 `dataVersion` 只表示资料版本。产品更新程序时，资料版本可以保持不变。包格式 2 和 3 都支持跨版本恢复，格式 1 缺少完整性校验，须先在支持该资料版本的产品中导入空目录并重新导出。

| 参数 | 用途 |
| --- | --- |
| `steps[n]` | 把资料版本 `n` 转到 `n + 1`。例如从 v1 到 v3 依次执行 `steps[1]`、`steps[2]`。同版本跳过转换，来源版本较新或缺少中间步骤时拒绝预览。 |
| `steps[n].required` | 按 `模块标识:模型名称` 列出该步输入必须具备的字段。列出的每个模型至少要有一条记录，且每条都要包含所有指定字段。传 `{}` 表示没有必需模型。值为 `0`、`false` 或 `null` 的字段仍算已提供。 |
| `steps[n].convert(records)` | 接收上一步返回的快照记录，第一步接收包中实际导出的记录。同步返回下一版的完整记录数组。保留需要迁移的 `model`、`ref` 和字段，原样返回无需转换的记录。附件原件和加密包中的凭据值由框架另行处理。 |
| `previewFields` | 按当前模型列出允许页面核对的字段。只展示命中字段的记录及其引用，分别来自转换结果和目标资料。传 `{}` 只看数量及工作安排。请勿列入敏感字段，获准预览的访问者都能看到这些内容。 |

转换函数只使用输入记录，保持相同输入得到相同输出，避免读写文件、请求外部服务或修改正在运行的产品。若值不符合业务规则，可抛出 `@rain-noyau/extension-contract` 的 `InvalidDraft`，错误消息将返回给调用方。请勿在消息中包含私密内容。

转换前先核对完整性、口令和凭据条目，然后在内存副本中逐步检查所需资料并转换。每一步都不会读取目标资料或填充模型默认值。最终记录的字段须符合当前 `fields` 规则。框架在独立的空数据库中校验字段类型、对象引用、业务唯一键和附件，再按已注册模块核对执行计划与历史工作。预览不执行 `afterRestore`，也不写入凭据库。[试一试已读进度示例](../../examples/extensions/transfer.md#conversion)

转换执行计划时，请保留任务名称、启用状态、补跑方式和对应计划类型的时间安排。任务记录须保留有效状态。推送记录须有渠道、可读的原接收目标和发送结果。缺少这些信息时预览会失败，例如没有 `enabled` 的计划不会按默认值启用。建议通过 [taskHistoryFields()](../tasks/api.md#task-history-fields) 和 [pushHistoryFields()](../push/api.md#history-fields) 选取历史字段。

## export {#export}

`callOperation("transfer", "export", input?)`

第三个参数接受 `{ tags?: string[], passphrase?: string }` 或标记数组。省略标记或传 `null` 使用默认选择，传 `[]` 生成零条记录的包。字段命中任一所选标记即收录一次。未声明标记的字段会跳过。一条记录的所有字段均未命中时，整条记录跳过。返回值 `data` 是包内对象的数量。

对每条命中标记的记录，`export` 和 `exportCredentials` 都会检查是否选齐[各组业务唯一键字段](./index.md#unique-keys)。漏选时返回 HTTP 400，消息按 `模块标识:模型名称.字段名` 列出缺失项。不会自动带出未选字段，也不会替换已有导出包。

接入 [Attachments](../attachments/api.md) 后，给业务记录的附件引用字段打标即可。Transfer 只收录命中标记的字段引用的原件，跳过 `null` 与空列表。相同摘要的原件只写入一次，保留引用列表的顺序与重复项。返回的对象数包含去重后的原件。[附件导出示例](../../examples/extensions/transfer.md#attachments)

不能直接给 `attachments:original` 指定导出标记。必需原件缺失或摘要与内容不符时，导出失败并保留旧包。普通包、加密包与带凭据的包使用同一套附件筛选规则。

产品页面负责收集口令。传入非空口令时，框架用 scrypt 派生密钥，再用 AES-256-GCM 加密整包。每次导出使用新的随机盐和 IV。口令只用于本次操作。忘记口令时，可以打开原资料，用新口令重新导出。省略口令且产品允许明文时，生成带 SHA-256 校验值的 JSON Lines 文件。

导出的字段来自同一个已提交版本。完整写入临时文件后，模块才替换指定路径上的旧包。

## exportCredentials {#export-credentials}

`callOperation("transfer", "exportCredentials", input)`

注册 `credentials` 并在 Transfer 选项中设置 `credentials: true` 后可用。请分别为 `credentials.list`、`transfer.exportCredentials` 和 `transfer.import` 授权。[完整示例](../../examples/extensions/credentials.md#transfer)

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
  conversion?: {
    from: number
    to: number
    incoming: SnapshotRecord[]
    removed: SnapshotRecord[]
  }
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
| `conversion` | 仅跨资料版本时返回。`from` 和 `to` 为来源与当前资料版本。`incoming` 列出转换后的可展示字段，`removed` 列出整份替换将移除的原资料中可展示的字段。两者都按 `previewFields` 筛选。 |
| `encrypted` | 整包是否已加密。 |
| `credentials` | `included` 列出将迁移并替换同名本机值的引用，`referencesOnly` 列出凭据模型中只带引用的项。均不含凭据值。后者可用 [credentials.status](../credentials/api.md) 单独核对。 |
| `incoming` | 将导入的记录总数、各模型数量，以及单列的原件数。跨版本时按转换结果统计。原件不计入 `records` 和 `models`。 |
| `removed` | 整份替换清除的原记录和原件，含未选中或已停用模块的资料。`files` 列出会一起移除的其他顶层文件和目录名。 |
| `skipped` | 使用任务与推送历史字段时，列出不会重跑的等待中及运行中任务标识、不会重发的待发及结果待确认提醒编号。原先处于执行中的工作仍需人工核对。 |
| `rescheduledPlans` | 将从下一个未来时刻开始的已启用计划标识。恢复前到期的触发不会补跑。 |

预览检查包格式、产品、资料版本、口令和完整性。确认时还会在暂存资料中检查业务唯一键、必需附件及目标凭据库。请使用资料目录外的包文件。旧格式 1 须先导入空目录并重新导出。

## cancelImport {#cancel-import}

传入 `{ token: string }` 取消本次预览，成功时 `data` 为 `null`。取消不会中断原有计划和发送。

## import {#import}

启用 `confirmImport` 后，授权页面传入 `{ token: string, passphrase?: string }`。加密包确认时须再次传入口令。成功时 `data` 为导入对象数，包含去重的原件。确认会等待后台工作收尾，请通过页面请求发起。后台函数内不能等待自己停止。

受理确认后，运行端暂停接受页面请求和后台新发起的 `call()`，等待已受理的写入和发送收尾。跨版本恢复会再次执行转换步骤，核对完整的转换结果，包括 `previewFields` 未列出的字段。成功时返回转换后的对象数，包含去重的附件原件。例如包内原有两条记录，转换后只保留一条且没有附件，返回 `1`。

运行端整理完记录、重新安排执行计划后，会在切换前再次核对目标目录和包文件。预览后目标资料、包文件或转换结果发生变化时，原确认失效。这包括等待期间保存的业务记录、刚取得的渠道回执，以及重排计划时新增的文件或被替换的包。请重新预览，将变化展示给用户。`replace: true` 不能跳过检查。[运行跨版本恢复示例](../../examples/extensions/transfer.md#conversion)

### 未启用预览的产品

仅支持与当前资料版本相同的包。`replace: true` 也不能直接导入其他版本。

第三个参数接受 `{ passphrase?: string, replace?: boolean }`。导入明文包时可以省略口令，加密包需要导出时的口令。模块从目标端配置的 `file` 读取包，检查完整性、产品标识、资料版本、对象引用和字段。旧格式 1 的明文包按资料版本 1 读取，沿用该格式的结构与记录数校验。返回值 `data` 是已导入的对象数量。对象沿用原来的 `$ref`。导入时按目标模型检查业务唯一键，缺少键字段或有重复键时返回 HTTP 400。传入 `replace: true` 仍会拒绝此类资料错误，原目录保持可用。其他未导出字段使用目标模型的默认值。

含附件的包须在目标端也注册附件模块，并声明相同的引用字段。恢复时核对包内引用和原件的 SHA-256 摘要。缺少必需原件、内容损坏或存在未引用的原件时，整次导入失败。原资料和原件仍可使用。导入成功的对象数包含原件。

未启用预览和凭据迁移时，导入空目录沿用普通操作的权限。整份替换默认仅供后台调用。将 `managementAccess.transfer.import` 设为 `local` 后，桌面 App 和本机入口可传入 `replace: true`，其他入口收到 HTTP 403。

新格式包导入非空目标时默认返回 HTTP 409。产品应说明未完成任务和旧资料的去向，在用户确认后传入 `replace: true`。旧目录中的设置、附件、任务状态及其他文件都会移除。普通包不会改变目录外的凭据库。

恢复带凭据的加密包需要导出时的口令和目标端可用的本机凭据库。目标端用自己的密钥重新加密选中项，同名本机值会被替换，其余本机值保持不变。即使目标资料目录为空，也要先确认目标凭据库适合接收该包。密钥不可用、口令错误或包损坏时，已有资料和可用凭据保留。

整份替换需要使用专用资料目录。请将产品页面和验证页面的构建文件放在该目录外，让两端在替换后仍能加载页面。

旧格式包没有整包校验值，仅可导入空资料目录。要用旧包替换已有资料，先将它导入空目录，核对读回的内容，再从该目录重新导出新格式包。

口令错误、包损坏、产品不符或资料版本不受支持时，原资料仍可使用。替换期间强制退出后，用任一端重新打开同一资料目录，核心会先完成恢复，产品只会读到完整的旧资料或新资料。

[在笔记示例中导出并读回附件](../../examples/features.md#transfer)
