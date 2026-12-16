# 验收桌面发布包

用最小笔记验证用户能从同一图标重开笔记、安装更新并在失败后回到旧版。要为自己的产品打包，请看[打包桌面 App](../guide/desktop-package.md)。

## 构建与运行

完成[准备示例](./notes.md#准备示例)后，在仓库根目录运行下面的命令。每次指定一个新输出目录。

### Windows

运行以下命令即可构建并验收两种格式。

```sh
node tests/desktop-package.cjs dist/desktop
```

### Ubuntu 24.04

先构建并核对归档。确认摘要与 `dist/desktop/manifest.json` 一致且 `/opt/notes` 尚不存在后，由管理员解压以保留 Electron 沙箱助手的权限。最后一条命令由普通用户运行。在已有图形桌面上可以省略 `xvfb-run -a`。

```sh
node src/examples/desktop/pack.cjs dist/desktop
sha256sum dist/desktop/*.tar.gz
sudo tar --extract --gzip --keep-old-files --same-permissions --directory /opt --file dist/desktop/*.tar.gz
xvfb-run -a node tests/desktop-package.cjs dist/desktop
```

## 核对重开和升级结果

Windows 会生成并分别验收免安装版和安装版，Ubuntu 会验收解压后的程序。测试从图形入口启动最小笔记，把最终文件名写入标题，把「从图形入口重开」写入正文。看到「已保存」后关闭窗口，再从同一入口打开并核对这两个值。安装版使用真实的 `.exe` 文件，在临时目录中先按默认位置安装，再选择含中文、空格和表情符号的目录。脚本核对两个快捷方式的目标、工作目录和启动结果。新版保存后，测试会短暂占用更新程序的文件。释放文件后，启动器应清理临时目录并正常退出，再次打开时能读到新版保存的内容。脚本还会检查安装位置不可用、目标或快捷方式已存在、目录联接指向资料目录、产品限制安装盘符等情形。后续保存、升级和回档使用自选位置的原快捷方式。[手动验证安装位置](../guide/desktop-package.md#windows-install)

验收脚本还会把带有资料迁移的 0.2.0 打包到 `dist/desktop/updates`，并在每种格式的主窗口点击「安装更新」。先用损坏的文件确认旧版拒绝升级且仍能保存，再用同一份完整更新包验证以下两种结果。

| 新版首次启动 | 从原图标重开后应看到什么 |
| --- | --- |
| 从主窗口读到转换后的正文后，测试产品拒绝确认，自动回到旧版 | 0.1.0 从原目录读回文件名和「从图形入口重开」，可以再次发起升级。 |
| 确认成功，把标题改为「新版保存」并保存 | 0.2.0 读回「新版保存」和「新版正文：从图形入口重开」。 |

新版测试包会隐藏系统标题栏，启用[页面窗口控制](../guide/desktop-package.md#window)。首次启动成功时，验收脚本会核对无边框窗口的页面尺寸为 900 × 640，并在保存后调用 `window.noyauWindow.close()` 关闭窗口。可以在对应记录的 `appearance` 中核对页面尺寸和控件是否可用。

## 检查验收记录

在 `dist/desktop` 中可以找到验过的原文件、`manifest.json` 和每份文件对应的 `.json` 记录。核对 `entry`、新旧包文件名和摘要。Windows 安装版的 `installation.default` 和 `installation.selected` 分别记录默认位置和自选位置的安装目录、快捷方式路径。展开 `upgrade`，逐项比较 `expected` 和 `actual` 的程序版本、Electron 版本、资料目录、资料版本、标题与正文。上面的命令使用同一版 Electron。仓库的「双端基本读写」工作流另用 Electron 44.10.2 构建旧版测试包，核对升级后主进程实际运行的 Electron 是否与新清单相符。[为自己的产品接入升级](../guide/desktop-package.md#upgrade)
