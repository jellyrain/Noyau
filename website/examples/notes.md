# 最小笔记

最小笔记是 Noyau 的官方示例。它用同一个笔记模块驱动 Vue 和 React 两种编辑器。你将在桌面 App 写下一条笔记，在浏览器修改它，再回到桌面确认修改已经保存。

想逐步接入这个示例，请看[从保存到定时导出](./note-export.md)。已经拿到产品发布包时，可以直接[按交付范围复验](./verification.md)，把结果填入[验收记录](./acceptance-record.md)。

## 准备示例

准备好 Git、Node.js 24.15.0 或更高版本，以及 pnpm 11.25.0。在有图形桌面的计算机上打开终端，运行以下命令获取源码。

```sh
git clone https://github.com/jellyrain/Noyau.git
cd Noyau
```

如果你已经有仓库副本，直接进入仓库根目录。从这里安装依赖、下载示例使用的 Electron 运行时，并构建产品页面。

```sh
pnpm install --frozen-lockfile
pnpm --filter @noyau-example/desktop exec install-electron
pnpm build
```

## 在桌面写一条笔记

```sh
pnpm desktop
```

在打开的笔记窗口里点击「新建」，将标题填为「换端试写」，正文填为「写于桌面」。点击「保存」，看到「已保存」后关闭窗口，等终端回到命令提示符。

::: tip 为什么要退出？
同一时刻，一个资料目录由一个运行实例独占。退出桌面 App 后，独立 Server 就能接管这份资料。示例的两端默认都使用当前用户主目录下的 `.noyau/notes`。
:::

## 在浏览器接着编辑

在同一个终端运行 `pnpm serve` 启动独立 Server。

```sh
pnpm serve
```

打开终端打印的本机地址，默认是 `http://127.0.0.1:3210`。选择「换端试写」，你应该能看到「写于桌面」。在正文末尾加上「，续于浏览器」，点击「保存」。

看到「已保存」后，回到终端按 `Ctrl+C` 停止 Server。再次运行 `pnpm desktop`，打开同一条笔记，正文应为「写于桌面，续于浏览器」。

## 验收独立 Server 发布包 {#server-package}

在已构建示例的仓库根目录运行下面的命令。每次使用一个新输出目录。验收脚本会打开无头浏览器，x64 使用 Chrome，Windows ARM64 使用 Edge。Ubuntu ARM64 上先在仓库根目录运行 `pnpm exec playwright-core install --only-shell chromium` 准备验收用的浏览器。验证桌面 App 占用时需要 Electron，在 Ubuntu 上还需要 `xvfb-run`。运行 Server 本身无需浏览器或图形桌面。

```sh
node tests/server-package.cjs dist/server
```

脚本将压缩包解压到临时目录，用包里的 `serve.cmd` 或 `serve` 从前台启动。它在 `127.0.0.1` 产品页把文件名写入标题，把「从本机入口重开」写入正文，看到「已保存」后发送 `Ctrl+C`。等 Server 报告「已停服」并退出后，脚本重新启动 Server，在新的浏览器页面读回这两个值。

脚本还会在 `updates/` 中打出验收用的 0.2.0 和 0.2.1 两个版本，执行[停服、更新和恢复](../guide/server-package.md#upgrade)。每次停服更新返回后，脚本会先检查原端口能否重新绑定，再从原命令启动并调用本机的 `notes/get`。

在 `dist/server` 中，`manifest.json` 记录文件名、版本和 SHA-256。打开压缩包同名的 `.json` 记录，检查实际系统、两次访问地址以及 `expected` 和 `actual`。两组标题和正文应完全相同。逐项查看 `upgrade.records` 中的端口、启动日志和读回值。

| 场景 | 预期结果 |
| --- | --- |
| Server 正在运行，或桌面 App 占用目录 | 更新命令提示占用。原版仍能读到「从本机入口重开」。 |
| 包校验失败、准备更新中断、新版拒绝就绪、记下成功前中断 | 从原目录读回原版正文、资料版本 v1。拒绝就绪时同一次启动就能提供旧版服务。 |
| 正常升级到 0.2.0 | 资料版本为 v2，读回「新版正文：从本机入口重开」。 |
| 升级到 0.2.1 后清理保护点时中断 | 重新启动 0.2.1，读回相同的新版正文和资料版本，回退程序和更新包缓存清理完毕。 |
| 在保存过程中按 Ctrl+C | 等保存完成后退出。再次启动可以读到「停服时保存的笔记」。 |

只生成压缩包时，在仓库根目录运行 `node src/examples/server/pack.cjs dist/notes-server`。[核对摘要并解压](../guide/server-package.md)后，在解压位置运行 `.\notes\serve.cmd` 或 `./notes/serve`。默认使用当前用户主目录下的 `.noyau/notes` 和端口 `3210`。也可以在命令后依次指定资料目录和端口，例如 `./notes/serve ./notes-data 3211`。

## 验收桌面发布包 {#desktop-package}

完成本页的「准备示例」后，在仓库根目录运行下面的命令。每次指定一个新输出目录。Windows 上运行以下命令即可构建并验收两种格式。

```sh
node tests/desktop-package.cjs dist/desktop
```

Ubuntu 24.04 上先构建并核对归档。确认摘要与 `dist/desktop/manifest.json` 一致且 `/opt/notes` 尚不存在后，由管理员解压以保留 Electron 沙箱助手的权限。最后一条命令由普通用户运行。在已有图形桌面上可以省略 `xvfb-run -a`。

```sh
node src/examples/desktop/pack.cjs dist/desktop
sha256sum dist/desktop/*.tar.gz
sudo tar --extract --gzip --keep-old-files --same-permissions --directory /opt --file dist/desktop/*.tar.gz
xvfb-run -a node tests/desktop-package.cjs dist/desktop
```

Windows 会生成并分别验收免安装版和安装版，Ubuntu 会验收解压后的程序。测试从图形入口启动最小笔记，把最终文件名写入标题，把「从图形入口重开」写入正文。看到「已保存」后关闭窗口，再从同一入口打开并核对这两个值。安装版在临时目录中安装和创建快捷方式。

验收脚本还会把带有资料迁移的 0.2.0 打包到 `dist/desktop/updates`，并在每种格式的主窗口点击「安装更新」。先用损坏的文件确认旧版拒绝升级且仍能保存，再用同一份完整更新包验证以下两种结果。

| 新版首次启动 | 从原图标重开后应看到什么 |
| --- | --- |
| 从主窗口读到转换后的正文后，测试产品拒绝确认，自动回到旧版 | 0.1.0 从原目录读回文件名和「从图形入口重开」，可以再次发起升级。 |
| 确认成功，把标题改为「新版保存」并保存 | 0.2.0 读回「新版保存」和「新版正文：从图形入口重开」。 |

在 `dist/desktop` 中可以找到验过的原文件、`manifest.json` 和每份文件对应的 `.json` 记录。核对 `entry`、新旧包文件名和摘要。展开 `upgrade`，逐项比较 `expected` 和 `actual` 的程序版本、Electron 版本、资料目录、资料版本、标题与正文。上面的命令使用同一版 Electron。仓库的「双端基本读写」工作流另用 Electron 44.10.2 构建旧版测试包，核对升级后主进程实际运行的 Electron 是否与新清单相符。[为自己的产品接入升级](../guide/desktop-package.md#upgrade)

## 通过局域网编辑 {#lan}

启动 `pnpm serve`，从终端打印的 `127.0.0.1` 地址打开笔记，点击「局域网访问」。这是笔记产品自己的设置页，通过 `system` 内置模块管理共享。勾选「开放局域网访问」，保留默认选中的「需要临时 key」，点击「应用设置」。页面会列出可分享的地址。

1. 在浏览器中打开一个可达的局域网地址。即使在本机访问这个地址，也会先看到笔记产品提供的验证界面。
2. 回到本机设置页，点击「生成临时 key」。在验证界面输入整串数字，点击「验证」，打开「换端试写」，修改正文并保存。刷新本机笔记页，可以读到新正文。
3. 在本机取消「开放局域网访问」，点击「应用设置」。之前通过局域网地址打开的笔记页此时无法继续读写，本机入口仍可使用。

每个 key 从生成时起独立有效五分钟，期间可由多台设备验证。浏览器会为当前站点记住验证状态，刷新或关闭重开后仍可使用。清除该站点的全部浏览数据后需要重新验证。取消「需要临时 key」并应用后，新浏览器即可直接读写。关闭共享或校验会作废所有已签发的 key。同一次运行中重新启用时，已验证的浏览器保留权限。

重启示例 Server 后，只有本机入口能打开笔记。再次开放并启用校验后，访客需要新的 key。单独运行桌面 App 时，笔记仅在桌面窗口中打开。[system 模块操作](../api/system-access.md)

## 导出笔记并在另一端读回 {#transfer}

从仓库根目录用一个新的资料目录启动示例。

```sh
pnpm serve ./notes-source 3210
```

1. 在本机产品页新建一条笔记，输入标题和正文，通过「选择附件」选一个小文件，点击「保存」。标题、正文和本次选择的附件在同一次保存中生效；整次请求默认最多 1 MiB，附件以 Base64 编码计入请求大小。
2. 在「手动导出与导入」中保留默认勾选的「笔记」和「设置」，输入本次导出的口令，再点击「导出到文件」。仓库根目录会出现加密包 `notes-source.noyau-export.jsonl`。其中包含笔记、附件，以及已保存的渠道地址和渠道 key。示例要求导出「设置」或「凭据」时加密。只选「笔记」时可以留空口令，导出明文包。已排队的发送和任务进度默认留在源机器。
3. 在仓库根目录打开另一个终端。运行下面两行命令，把包复制到目标资料目录旁边，再用桌面 App 打开空目录。在另一台机器上读回时，也按目标资料目录名称放置包。

```sh
node -e "require('node:fs').copyFileSync('notes-source.noyau-export.jsonl', 'notes-target.noyau-export.jsonl')"
pnpm --filter @noyau-example/desktop exec electron . --data-dir="$PWD/notes-target"
```

在桌面主窗口输入刚才的口令，点击「从文件导入」，打开导入的笔记。标题和正文应与保存时相同，点击「附件 1」可下载并核对文件内容。忘记口令时，回到仍持有原笔记的一端，用新口令重新导出并复制新包。

要验证替换，可以在目标端把标题改为「仅在目标端」并保存。再次输入口令导入，先取消确认，标题应保持「仅在目标端」。重复导入并确认整份替换，标题应恢复为包中的值。目标目录中独有的设置、附件和未完成任务也会移除。

也可以用 `pnpm serve ./notes-target 3211` 打开空目录，从本机产品页执行同样的导入。每次复验使用一个新的目标目录。手动导出可以直接运行，无需配置调度或推送。[Transfer 方法与模块操作](../extensions/transfer/api.md)

## 导出完成后提醒 QQ 好友和群

如果你已有 OneBot v11 HTTP 服务，可用 `--onebot-config` 启用示例的 QQ 导出提醒。两端各导出一次，可以拿到四个消息编号，在好友和群会话中按运行端与时间逐条核对。[配置服务并核对提醒](../extensions/push-qq-onebot/index.md#verify)

## 切换主题 {#theme}

在笔记工具栏打开「外观」，选中「护眼」。看到「主题选择已保存」后，编辑区、工具栏和外观弹窗都应使用护眼配色。同时打开的其他笔记页会自行切换。停止 Server 并用桌面 App 打开同一资料目录，页面应沿用「护眼」。[在自己的产品中接入主题](../extensions/theme/index.md)

## 换一种界面

示例默认使用 Vue。关闭桌面 App 后，加上 `--ui=react` 就可以用 React 界面打开刚才的资料。

```sh
pnpm serve --ui=react
```

在新界面中打开「换端试写」，仍然可以看到刚才保存的正文。

## 对照源码

下面是示例实际使用的产品入口。`page` 随所选编辑器切换，`modules` 始终注册同一个笔记模块。

<<< ../../src/examples/notes/index.ts

[笔记模块](https://github.com/jellyrain/Noyau/blob/main/src/examples/notes/note-module.ts) · [桌面 App 入口](https://github.com/jellyrain/Noyau/blob/main/src/examples/desktop/index.cjs) · [独立 Server 入口](https://github.com/jellyrain/Noyau/blob/main/src/examples/server/index.cjs)
