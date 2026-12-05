# 最小笔记

最小笔记是 Noyau 的官方示例。它用同一个笔记模块驱动 Vue 和 React 两种编辑器。你将在桌面 App 写下一条笔记，在浏览器修改它，再回到桌面确认修改已经保存。

本页直接运行仓库中的完整应用。想从空目录编写自己的产品，请从[快速上手](../guide/quick-start.md)开始。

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

## 继续体验

完成上面的换端编辑后，可以按需要尝试以下功能，各节不必依次完成。

| 你想体验的功能 | 阅读位置 |
| --- | --- |
| 让另一台设备编辑笔记 | [局域网访问](#lan) |
| 将笔记和附件导出，再读回 | [导入导出](#transfer) |
| 让两个运行端沿用同一主题 | [切换主题](#theme) |
| 用 React 打开同一份资料 | [换一种界面](#change-ui) |

## 通过局域网编辑 {#lan}

启动 `pnpm serve`，从终端打印的 `127.0.0.1` 地址打开笔记，点击「局域网访问」。这是笔记产品自己的设置页，通过 `system` 内置模块管理共享。勾选「开放局域网访问」，保留默认选中的「需要临时 key」，点击「应用设置」。页面会列出可分享的地址。

1. 在浏览器中打开一个可达的局域网地址。即使在本机访问这个地址，也会先看到笔记产品提供的验证界面。
2. 回到本机设置页，点击「生成临时 key」。在验证界面输入整串数字，点击「验证」，打开「换端试写」，修改正文并保存。刷新本机笔记页，可以读到新正文。
3. 在本机取消「开放局域网访问」，点击「应用设置」。之前通过局域网地址打开的笔记页此时无法继续读写，本机入口仍可使用。

临时 key 在生成后五分钟内有效，已验证的浏览器可继续使用，直到 Server 重启。重启后需要重新开放共享、生成 key 和验证。其他开关对授权的影响见[局域网访问指南](../guide/lan-access.md#临时-key-和浏览器授权)。

## 导出笔记并在另一端读回 {#transfer}

从仓库根目录用一个新的资料目录启动示例。

如果上一节的 Server 或桌面 App 还在运行，请先退出。本节的源目录和目标目录分别使用两份资料。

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

## 切换主题 {#theme}

在笔记工具栏打开「外观」，选中「护眼」。看到「主题选择已保存」后，编辑区、工具栏和外观弹窗都应使用护眼配色。同时打开的其他笔记页会自行切换。停止 Server 并用桌面 App 打开同一资料目录，页面应沿用「护眼」。[在自己的产品中接入主题](../extensions/theme/index.md)

## 换一种界面 {#change-ui}

示例默认使用 Vue。关闭桌面 App 后，加上 `--ui=react` 就可以用 React 界面打开刚才的资料。

```sh
pnpm serve --ui=react
```

在新界面中打开「换端试写」，仍然可以看到刚才保存的正文。

## 对照源码

下面是示例实际使用的产品入口。`page` 随所选编辑器切换，`modules` 始终注册同一个笔记模块。

<<< ../../src/examples/notes/index.ts

[笔记模块](https://github.com/jellyrain/Noyau/blob/main/src/examples/notes/note-module.ts) · [桌面 App 入口](https://github.com/jellyrain/Noyau/blob/main/src/examples/desktop/index.cjs) · [独立 Server 入口](https://github.com/jellyrain/Noyau/blob/main/src/examples/server/index.cjs)
