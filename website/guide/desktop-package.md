# 桌面 App 打包

[packDesktop(options)](../api/desktop.md#pack-desktop) 将 Electron、产品入口、页面和运行依赖打成发布包。返回值和输出目录的 `manifest.json` 一致，每个文件对应一项，包含版本、平台、架构和 SHA-256 摘要。

## 格式与构建条件

| 目标 | `formats` | 交付方式 |
| --- | --- | --- |
| Windows x64 | `zip`、`exe`，默认两者都生成 | 解压运行或安装到当前用户目录 |
| Ubuntu 24.04 x64、ARM64 | `tar.gz` | 解压后由普通用户运行 |

在对应系统和架构上构建。打包使用系统的 `tar`。Windows 安装版及支持升级的图形入口需要 .NET Framework 编译器，Ubuntu 支持升级的入口需要 `cc`。Ubuntu 的 `chrome-sandbox` 须由 root 持有并保留 `4755` 权限。

## 打包参数

| 选项 | 取值与约束 |
| --- | --- |
| `project` | 项目根目录。`package.json` 需声明版本，`dependencies` 锁定 `@rain-noyau/desktop` 的精确版本 |
| `product` | 文件和快捷方式使用的产品标识 |
| `entry` | 相对项目目录的 Electron 主进程入口，启用升级后改为产品工厂 |
| `files` | 需一起分发的本地模块、构建好的页面和图标。运行依赖从 `dependencies` 收集 |
| `output` | 尚未创建的输出目录，不能放进 `files` |

### Windows 安装位置 {#windows-install}

默认位置为 `%LOCALAPPDATA%\Programs\<产品标识>`。用户可另选可写父目录。`installDrives` 限制可选盘符，省略时不限制。已有同名路径或快捷方式时安装停止。固定安装的程序目录与资料目录不能重叠。

## 主窗口和标题栏 {#window}

在桌面产品入口设置 [window](../api/desktop.md#window)。`width`、`height` 控制尺寸，`frame` 和 `titleBarStyle` 控制系统边框和标题栏。要用页面按钮操作窗口，开启 `controls`。只有桌面主页面会获得 `window.noyauWindow`。

## 托盘与后台驻留 {#tray}

配置 [tray](../api/desktop.md#tray) 后，关窗会隐藏主窗口，后台工作继续，资料目录仍由 App 占用。要交给 Server 或执行退出时安装的更新，需要真正退出应用。

## 应用内更新 {#upgrade}

从首版开始配置 `upgrade.directory`，使用相对用户主目录的资料路径。`entry` 导出[桌面产品工厂](../api/desktop.md#desktop-update)。更新需匹配产品、平台、架构和格式。何时切换程序由[桌面更新策略](../extensions/updates/desktop.md)决定。

## 便携目录 {#portable}

设置 `upgrade.portable` 为 `true`，同时省略 `directory`。便携版仅支持压缩包。程序、资料和运行文件分别放在 `program`、`data`、`runtime` 下。

移动前退出所有使用该目录的实例，保留完整目录和隐藏文件。路径改变后，按[便携目录确认规则](../api/session.md#portable)区分移动与副本，避免两份资料同时执行后台任务。

[示例 · 生成桌面包并配置窗口和托盘](../examples/pack-desktop.md)
