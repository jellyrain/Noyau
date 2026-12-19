# Transfer HTTP 端点

先在产品入口注册 Transfer。桌面 App 和独立 Server 都可通过以下 URL 操作宿主上配置的文件。各端点都接受 JSON 正文，请设置 `Content-Type: application/json`。[安装与接入](./index.md) · [方法与模块操作](./api.md)

## POST /api/modules/transfer/export {#export}

将匹配导出标记的资料写入包文件。正文可传 `null` 采用默认标记，传字符串数组选择标记，或传 `{ tags?: string[], passphrase?: string }`。选中的标记要求加密时，须传非空口令。标记或口令无效返回 400。命中记录缺少任一业务唯一键字段时也返回 400，正文列出[遗漏的字段](./index.md#unique-keys)，旧包保持不变。

成功响应为 `{ data: number, version: string }`，其中 `data` 是写入的对象数。产品可通过 `requireEncryption` 为自己的标记指定加密要求。

接入附件模块后，`export` 和 `exportCredentials` 都会[随所选字段导出原件](./index.md#attachments)，返回的对象数包含去重后的原件。必需原件缺失或校验失败返回 400，旧包保持不变。

## POST /api/modules/transfer/exportCredentials {#export-credentials}

启用 `credentials: true` 后，调用 [凭据状态列表](../credentials/http.md) 供用户选择，再将所选引用和口令传给本端点。正文类型为 `{ tags?: string[], credentials: string[], passphrase: string }`。

成功响应为 `{ data: number, version: string }`，`data` 只统计资料记录数。口令缺失或只有空白、凭据不可迁移、引用列表为空或重复时返回 400。所选记录沿用 `export` 对业务唯一键的检查。普通 `export` 传入 `credentials` 也返回 400。

## POST /api/modules/transfer/preview {#preview}

启用 `confirmImport: true` 后可用。正文传 `null` 或 `{ passphrase: string }`。桌面 App 显示文件选择器，独立 Server 读取产品指定文件。成功响应的 `data` 是[预览结果](./api.md#preview)，取消选择为 `null`。口令错误、包格式或完整性无效返回 400。

跨资料版本预览另返回 `data.conversion`，包含版本号 `from`、`to` 和按产品声明筛选的 `incoming`、`removed` 记录数组。产品不符、来源资料版本过新、必需字段或转换步骤缺失、结果校验失败时返回 400，正文说明原因。预览和取消分别授权，未获授权返回 403。

## POST /api/modules/transfer/cancelImport {#cancel-import}

正文传 `{ token: string }`。成功响应的 `data` 为 `null`，预览标识失效。标识不匹配返回 409。

## POST /api/modules/transfer/import {#import}

启用 `confirmImport` 后，正文传 `{ token: string, passphrase?: string }`。预览、取消和导入分别检查权限，未授权返回 403。缺少有效标识、目标资料变化或文件被替换返回 409。即使传入 `replace: true` 也须重新预览并确认。等待在途工作收尾和替换期间，新的模块请求返回 503。口令或资料错误返回 400。成功响应的 `data` 是导入对象数。

跨版本恢复必须先预览。确认时重新转换，若结果和预览时不同，返回 409。请用新的预览结果再次征得用户确认。成功后 `data` 为转换后导入的对象数，包含去重后的原件。未启用预览时直接导入旧资料版本的包返回 400。

未启用预览时，从注册模块时指定的文件读回资料。明文包可传 `{}`，加密包传 `{ passphrase: string }`。成功响应为 `{ data: number, version: string }`，其中 `data` 是读回的对象数。

启用凭据迁移后，`import` 和 `exportCredentials` 分别检查管理权限，未授权返回 403。未启用迁移的产品无法导入带凭据的包。提供口令也不能导入含凭据的明文包。

未启用预览和凭据迁移时，导入空目录沿用普通操作的权限。传入 `replace: true` 须有 `transfer.import` 权限，未授权返回 403。未启用预览且目标已有资料时，新格式包默认返回 409。向用户说明旧资料、附件和任务会被整体替换，取得确认后再传 `replace: true`。旧格式包只支持导入空资料目录。口令错误、文件不匹配或校验失败返回 400。包中缺少必要键字段或出现重复的业务唯一键也返回 400，确认整份替换仍会拒绝导入，原资料不变。

有附件时，`data` 包含读回的原件数。包内缺少必需原件、原件内容校验失败或含未引用的原件时返回 400。即使传入 `replace: true`，原资料和原件也都保留。

[查看导入确认参数](./api.md#import)
