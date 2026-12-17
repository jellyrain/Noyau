# 独立 Server 打包

[packServer(options)](../api/server.md#pack-server) 将当前 Node.js、产品入口、页面和运行依赖打成压缩包。用户解压后可直接启动，无需另装 Node.js。

## 构建与交付

| 平台 | 文件格式 | 启动入口 |
| --- | --- | --- |
| Windows | `.zip` | `serve.cmd` |
| Ubuntu 24.04 | `.tar.gz` | `./serve` |

使用与目标系统、架构一致的构建机、官方发行的 Node.js 24.15.0 或更高版本以及系统 `tar`。原生模块须匹配打入包中的 Node.js。生成的 `manifest.json` 记录产品版本、运行时版本、平台、架构、文件名和 SHA-256。

## 打包参数

| 选项 | 取值与约束 |
| --- | --- |
| `project` | 项目目录。`package.json` 声明产品版本，`dependencies` 锁定 `@rain-noyau/server` 版本 |
| `product` | 发布包和解压目录使用的标识 |
| `entry` | 普通包使用调用 [serve](../api/server.md#serve) 的启动文件，自行处理停服信号并等待 `close()` 完成 |
| `files` | 相对项目目录的页面和本地模块，排除资料目录、输出目录和 `node_modules` |
| `output` | 尚未创建的输出目录 |
| `upgrade.directory` | 可选。相对用户主目录的资料路径，启用后 `entry` 导出同步产品工厂 |

运行依赖按 `dependencies` 收集。要避免把桌面依赖打入 Server 包，两端可各用一份 `package.json`，共用产品入口。

## 停服更新 {#upgrade}

启用升级后，产品工厂接收实际资料目录和产品参数，返回包含 [upgrade](../api/launcher.md#upgrade-declaration) 的产品入口。框架负责启动和停服。

| [命令](../api/server.md#commands) | 行为 |
| --- | --- |
| `serve [资料目录] [端口] [产品参数...]` | 首次启动绑定资料目录。默认端口 `3210` |
| `Ctrl+C` | 等待在途写入完成并释放资料目录 |
| `update <清单路径> [产品参数...]` | 停服后校验并准备更新。命令结束时端口仍关闭 |
| 再次执行原 `serve` 命令 | 切换到新版并确认就绪。失败时按[回档规则](./upgrade.md)恢复 |

清单和压缩包放在同一目录，使用相同的产品参数。程序、资料和下载目录应互相分开。

### 在线下载 {#online}

通过[更新扩展](../extensions/updates/index.md)在运行中检查和下载。状态为 `ready` 后，核对 `canUpdateInPlace`。支持原地升级时，将 `manifest` 返回的本地清单路径传给停服后的 `update`。

[示例 · 生成 Server 包并停服更新](../examples/pack-server.md)
