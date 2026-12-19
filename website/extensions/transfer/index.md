# 备份导出与导入 {#transfer}

按标记导出所选字段，将备份导入空目录或替换已有资料。

[createTransferModule 参数与返回值](./api.md) · [HTTP 端点](./http.md)

## 安装 {#安装}

```sh
pnpm add --save-exact @rain-noyau/transfer@0.7.1 @rain-noyau/extension-contract@0.7.1
```

## 注册模块 {#接入自己的产品}

从 `@rain-noyau/transfer` 导入 `createTransferModule`。将返回的模块加入[产品入口](../../guide/product-entry.md)的 `modules`。

`createTransferModule(options)` 用 `product` 和 `dataVersion` 标明产品和资料版本。`file` 指向运行端上的专用文件，放在资料目录之外，父目录须已存在。

## 导出字段 {#导出一次}

`fields` 按 `模块标识:模型名称` 声明各字段的标记。[export](./api.md#export) 默认选择 `defaultTags`。一个字段命中任意所选标记就收录一次。传空数组时不导出记录。

### 唯一键 {#unique-keys}

每条选中记录必须包含所有业务唯一键字段。漏选时返回 HTTP 400，列出缺失字段，原导出包保持不变。其他未选字段在导入时采用目标模型的默认值。

### 附件与凭据 {#attachments}

已声明的[附件字段](../attachments/index.md)会连同引用的原件一起导出。迁移本机凭据需注册[凭据模块](../credentials/index.md#transfer)，开启 `credentials` 并单独授权 [exportCredentials](./api.md#export-credentials)。

## 导入与替换 {#导入已有资料的目录}

| 方式 | 行为 |
| --- | --- |
| 普通导入 | 未启用预览和凭据迁移时可直接[导入空目录](./api.md#import) |
| 整份替换 | 需要授权 `transfer.import`，既有资料中未包含在包内的内容也会移除 |
| `confirmImport` | 先用 [preview](./api.md#preview) 核对影响，使用一次性 `token` 确认或[取消](./api.md#cancel-import)。文件或资料变动后重新预览 |

恢复备份会跳过历史待执行任务与待发提醒。需要继续这些工作时，请让另一端接管原资料目录。

## 恢复旧版导出包 {#conversion}

想在新版中保留旧版已读进度，可以启用 `confirmImport`，用 [`conversion`](./api.md#conversion) 声明从每个旧资料版本到下一版的转换步骤。部分导出包只要包含转换所需的资料，就能预览。若缺少必需字段，请在原资料中重新选择导出标记。

产品用 `previewFields` 选择能向页面展示的字段。预览时，请让用户同时核对转换后的进度和将移除的收藏。即使只导出了进度，整份替换仍会移除目标资料目录中的收藏。取消预览后，原资料、凭据和执行计划保持不变。

分别授权 `transfer.preview`、`transfer.cancelImport` 和 `transfer.import`。用户确认后，把预览返回的 `token` 交给 [import](./api.md#import)。运行端暂停受理新工作，等在途写入和发送结束后再核对资料。收到 409 时请重新预览，让用户核对包括新写入在内的替换范围，再决定是否继续。

恢复成功后，旧任务和旧提醒只保留历史。已启用的计划从严格晚于恢复时刻的下一次安排继续，暂停的计划保持暂停。若转换或整理记录失败，原资料和调度仍可使用。

[示例 · 核对将移除的收藏，确认恢复已读进度](../../examples/extensions/transfer.md#conversion)

[示例 · 导出笔记、附件并预览替换](../../examples/extensions/transfer.md)
