# 独立 Server

用 [serve()](#serve) 启动服务，用 [packServer()](#pack-server) 生成发布包。要在原终端安装更新，请查看 [serve 和 update 命令](#commands)。

## serve() {#serve}

从 `@rain-noyau/server` 导入。在 Node.js 中启动独立 Server，供本机浏览器访问。

```ts
function serve(product: HostProduct, directory: string, port?: number, options?: {
  portable?: PortableOptions
  retryMigration?: boolean
  upgradeId?: string
  confirmUpgrade?(url: string): void | Promise<void>
  canUpdateInPlace?(product: string, version: string): boolean
}): Promise<{
  url: string
  close: () => Promise<void>
}>
```

- `product` 和 `directory` 分别指定产品入口与资料目录。
- 接管便携目录时，路径变化尚未确认或副本已暂停，Server 会提供业务读写并暂停后台工作。自定义本机确认流程可传入 [portable](./session.md#portable)。
- `port` 默认是 `3210`。传入 `0` 让系统分配可用端口。
- 用户确认重试迁移后，传入 `{ retryMigration: true }` 作为第四个参数。[迁移历史资料](../guide/migration.md)
- 使用 [固定入口](./launcher.md#launch-product) 时，把它给出的 `upgradeId` 原样传入。首次监听后会从本机 URL 调用 `product.upgrade.read` 指定的操作，产品确认后由核心记录成功。恢复后的启动日志包含失败阶段、实际程序版本、目录和资料版本。
- 自行切换程序时，传入 `confirmUpgrade(url)`。开始监听后，通过传入的本机 URL 调用产品读取接口。确认整次升级成功后返回，框架才清理迁移保护点并启动任务。启动或确认失败会关闭会话并恢复起始资料版本。
- 由支持升级的发布包启动时，框架提供 `canUpdateInPlace(product, version)`，核对产品标识、当前版本和本机更新命令。直接调用 `serve()` 时默认不支持原地升级。自行实现固定入口时，仅在本次安装确实提供对应版本的更新入口时返回 `true`。
- 启动后，从 `url` 读取实际的 `127.0.0.1` 访问地址。调用并等待 `close()` 后，其他实例就可以接管资料目录。

启动时使用本机访问。产品可在运行中开启局域网访问。[system 模块操作](./system-access.md) · [局域网 HTTP 端点](./http/server-access.md)

## packServer() {#pack-server}

从 `@rain-noyau/server/pack` 导入，在 Node.js 构建脚本中同步调用。[打包独立 Server](../guide/server-package.md)

```ts
function packServer(options: {
  project: string
  product: string
  entry: string
  files?: readonly string[]
  upgrade?: { directory: string }
  output: string
}): Array<{
  product: string
  version: string
  runtime: 'server'
  platform: 'windows' | 'ubuntu'
  arch: 'x64' | 'arm64'
  format: 'zip' | 'tar.gz'
  file: string
  noyauVersion: string
  nodeVersion: string
  sha256: string
}>
```

- `project` 是产品目录。打包时读取其中的 `package.json`，核对 `dependencies` 中锁定的 `@rain-noyau/server` 版本和实际使用的框架版本。
- `product` 用作文件名中的产品标识和解压后的目录名。以英文字母或数字开头，可以包含连字符和下划线。
- 省略 `upgrade` 时，`entry` 是由 Node.js 执行的启动文件。`serve.cmd` 和 `serve` 会把命令行参数传给它。由入口调用 [serve()](#serve) 并处理停服信号。
- 指定 `upgrade` 时，`directory` 是用户主目录下的相对资料目录，不能包含 `..`。`entry` 导出同步函数 `(directory: string, args: string[]) => HostProduct & { upgrade: UpgradeDeclaration }`。它接收实际资料目录和产品参数，返回带有[升级声明](./launcher.md#upgrade-declaration)的产品入口。`upgrade.version` 须与项目的 `package.json` 版本一致。准备更新时也会调用该函数，请将监听、停服和启动任务交给框架。
- `files` 默认为空数组，列出随入口交付的本地文件和目录。`entry` 和 `files` 都使用相对 `project` 的路径。目录会递归复制，请避开符号链接、`node_modules`、资料目录和打包输出。
- `output` 是尚未创建的输出目录。`project` 和 `output` 的相对路径从执行构建脚本时的工作目录解析。

打包时会找到工作区依赖的实际目录并复制。对于依赖目录内部的符号链接，Ubuntu 包会保留指向包内文件的相对链接，指向包外时会报错。Windows 包不支持依赖目录内部的链接，请先将这些依赖构建为普通文件。

返回与 `manifest.json` 内容相同的数组，包含本次生成的一个文件。Windows 生成 `.zip`，Linux 生成面向 Ubuntu 24.04 的 `.tar.gz`。清单记录产品标识、产品版本、运行端、目标平台、架构、格式、文件名、实际打入的 Noyau 和 Node.js 版本，以及压缩包的 SHA-256 十六进制摘要。

平台或架构不受支持、入口或资源无效、依赖缺失、框架版本不一致、输出目录已存在或打包失败时会抛出错误。

## 支持升级的命令 {#commands}

启用 `upgrade` 后，Windows 包提供 `serve.cmd` 和 `update.cmd`，Ubuntu 包提供同名的无扩展名命令。[停服并更新](../guide/server-package.md#upgrade)

- `serve [资料目录] [端口] [产品参数...]` 在前台运行，端口默认是 `3210`。前两个位置参数可以从末尾省略，遇到以 `--` 开头的参数时，其余参数都交给产品。首次启动后绑定实际资料目录。按 `Ctrl+C` 等待在途写入完成、目录释放和命令退出。
- `update <清单路径> [产品参数...]` 使用已绑定的目录，按当前产品、运行端、平台、架构和格式选择清单中的更新包。准备完成后退出，端口保持关闭。请将可信清单和它列出的压缩包放在同一目录，使用与 `serve` 相同的产品参数。

接入[在线更新](../guide/server-package.md#online)后，从 `updates.status` 获取 `canUpdateInPlace`。下载完成且支持原地升级时，停服后把 `manifest` 返回的本地路径传给 `update`，路径含空格时请加引号。`update` 不启动服务，原 `serve` 命令负责首次启动和读回。

正常停服或准备成功时退出码为 `0`。目录占用、更新包校验失败或无法恢复时，终端报告原因并以非零状态退出。
