---
aside: false
---

# 桌面 App

## runDesktop() {#run-desktop}

从 `@rain-noyau/desktop` 导入。在 Electron 主进程的入口调用它，框架会注册页面协议、等待应用就绪并打开主窗口。

```ts
function runDesktop(product: HostProduct, directory: string, options?: {
  retryMigration?: boolean
  upgradeId?: string
  confirmUpgrade?(window: BrowserWindow): void | Promise<void>
}): Promise<BrowserWindow>
```

- `product` 指定要加载的页面和业务模块。
- `directory` 指定资料目录。普通启动时会创建缺失的目录。升级时必须打开原目录。
- 用户确认重试上一次失败的迁移后，传入 `{ retryMigration: true }`。[迁移历史资料](../guide/migration.md)
- 使用 [固定入口](./product-entry.md#launch-product) 时，把它给出的 `upgradeId` 原样传入。首次启动会在主窗口调用 `product.upgrade.read` 指定的操作，产品确认后由核心记录成功。回档后首次打开会显示失败阶段、实际程序版本、目录和资料版本。
- 自行切换程序时，传入 `confirmUpgrade(window)`。主窗口加载后，通过产品页面读回原目录中的预期数据。确认整次升级成功后返回，框架才清理迁移保护点并启动任务。抛错或返回被拒绝的 Promise 会关闭会话并回到起始资料版本。
- 启动成功后，Promise 返回 Electron 的 `BrowserWindow`。同一资料目录已由其他实例占用时，Promise 拒绝，通过目录别名启动也遵循这一规则。普通启动会弹出提示。带 `upgradeId` 的候选程序直接报告启动失败并退出，由固定入口处理恢复。

## packDesktop() {#pack-desktop}

从 `@rain-noyau/desktop/pack` 导入，在 Node.js 构建脚本中同步调用。[打包桌面 App](../guide/desktop-package.md)

```ts
type Format = 'zip' | 'exe' | 'tar.gz'

function packDesktop(options: {
  project: string
  product: string
  entry: string
  files?: readonly string[]
  output: string
  formats?: readonly Format[]
}): Array<{
  product: string
  version: string
  runtime: 'desktop'
  platform: 'windows' | 'ubuntu'
  arch: 'x64' | 'arm64'
  format: Format
  file: string
  noyauVersion: string
  sha256: string
}>
```

- `project` 是桌面项目目录，打包时读取其中的 `package.json` 和已安装的依赖。
- `product` 用于发布包名、程序名和快捷方式名。以英文字母或数字开头，可以包含连字符和下划线。
- `entry` 是 Electron 主进程入口。`files` 列出附带的文件和目录，默认为空数组。两者都用相对项目目录的路径，目录会递归复制。请直接指定实际文件，避开符号链接、资料目录和输出目录。
- `output` 是尚未创建的输出目录。它和 `project` 的相对路径均从调用脚本时的工作目录解析。
- `formats` 默认选择本机的全部格式。Windows 可选 `zip`、`exe` 中的一种或两种。Linux 构建机生成面向 Ubuntu 24.04 的 `tar.gz`。清单中的 `platform` 表示交付目标，验收时请在对应架构的目标系统上运行最终文件。

返回值与输出目录中的 `manifest.json` 内容相同。每项包含产品标识和版本、运行端、平台、架构、格式、文件名、实际框架版本及最终文件的 SHA-256 十六进制摘要。依赖缺失、框架版本不一致、平台或格式不受支持、输出目录已存在或打包失败时抛出错误。
