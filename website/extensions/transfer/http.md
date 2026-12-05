# Transfer HTTP 端点

先在产品入口注册 Transfer。桌面 App 和独立 Server 都可通过以下 URL 操作宿主上配置的文件。两个端点都接受 JSON 正文，请设置 `Content-Type: application/json`。[安装与接入](./index.md) · [方法与模块操作](./api.md)

## POST /api/modules/transfer/export {#export}

将匹配导出标记的资料写入包文件。正文可传 `null` 采用默认标记，传字符串数组选择标记，或传 `{ tags?: string[], passphrase?: string }`。选中的标记要求加密时，须传非空口令。标记或口令无效返回 400。

```json
{ "tags": ["设置"], "passphrase": "本次导出口令" }
```

成功响应为 `{ data: number, version: string }`，其中 `data` 是写入的对象数。产品可通过 `requireEncryption` 为自己的标记指定加密要求。

## POST /api/modules/transfer/import {#import}

从注册模块时指定的文件读回资料。明文包可传 `{}`，加密包传 `{ passphrase: string }`。成功响应为 `{ data: number, version: string }`，其中 `data` 是读回的对象数。

目标已有资料时，新格式包默认返回 409。向用户说明旧资料、附件和任务会被整体替换，取得确认后再传 `replace: true`。旧格式包只支持导入空资料目录。口令错误、文件不匹配或校验失败返回 400。

[查看导入确认示例](./api.md#import)
