# 最小笔记

最小笔记是 Noyau 的官方示例。它用同一个笔记模块驱动 Vue 和 React 两种编辑器。你将在桌面 App 写下一条笔记，在浏览器修改它，再回到桌面确认修改已经保存。

已经跑过示例？可以[逐步接入保存、手动导出和定时任务](./note-export.md)，或[试用局域网和扩展包](./features.md)。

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

在同一个终端启动独立 Server。

```sh
pnpm serve
```

打开终端打印的本机地址，默认是 `http://127.0.0.1:3210`。选择「换端试写」，你应该能看到「写于桌面」。在正文末尾加上「，续于浏览器」，点击「保存」。

看到「已保存」后，回到终端按 `Ctrl+C` 停止 Server。再次运行 `pnpm desktop`，打开同一条笔记，正文应为「写于桌面，续于浏览器」。

## 换一种界面

示例默认使用 Vue。关闭桌面 App 后，加上 `--ui=react` 就可以用 React 界面打开刚才的资料。

```sh
pnpm serve --ui=react
```

在新界面中打开「换端试写」，仍然可以看到刚才保存的正文。

## 对照源码

Vue 和 React 各有一份页面，读写用的是同一个笔记模块。可以从下面几个文件开始。

| 想看什么 | 文件 |
| --- | --- |
| 切换页面、注册模块 | [产品入口](https://github.com/jellyrain/Noyau/blob/main/src/examples/notes/index.ts) |
| 保存、查询和更新笔记 | [笔记模块](https://github.com/jellyrain/Noyau/blob/main/src/examples/notes/note-module.ts) |
| 在两个运行端打开同一份资料 | [桌面 App 入口](https://github.com/jellyrain/Noyau/blob/main/src/examples/desktop/index.cjs) · [独立 Server 入口](https://github.com/jellyrain/Noyau/blob/main/src/examples/server/index.cjs) |

::: details 展开完整产品入口
<<< ../../src/examples/notes/index.ts
:::

## 继续体验

- <span id="lan"></span>[从另一台设备编辑笔记](./features.md#lan)
- <span id="theme"></span>[切换主题并在另一端沿用](./features.md#theme)
- <span id="transfer"></span>[导出笔记与附件，再用另一端读回](./features.md#transfer)
- <span id="导出完成后提醒-qq-好友和群"></span>[导出后发送 QQ 提醒](../extensions/push-qq-onebot/index.md#verify)

## 验证发布包

已有最终文件时，可以直接[按交付范围复验](./verification.md)，将每份文件的摘要、操作和读回值填入[验收记录](./acceptance-record.md)。要从源码构建示例包，请按运行端选择以下步骤。

- <span id="desktop-package"></span>[验收桌面发布包](./desktop-package.md)，核对从图标重开、应用内更新和回档。
- <span id="server-package"></span>[验收独立 Server 发布包](./server-package.md)，核对停服、更新和重启读回。
- [验证历史资料兼容性](./compatibility.md)，用新版读取旧目录和导出包。
