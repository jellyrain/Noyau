# 最小笔记

想看看一个完整的 Noyau 应用怎么写？运行这个示例，你可以在浏览器里新建和编辑多条笔记，换到桌面后接着写。Vue 和 React 两套界面共用同一个笔记模块。

如果只想从空目录开始，推荐先试[记事页](./notepad.md)。

## 准备示例

准备好 Git、Node.js 24.15.0 或更高版本和 pnpm 11.25.0。打开终端，获取仓库源码。

```sh
git clone https://github.com/jellyrain/Noyau.git
cd Noyau
```

如果已有仓库副本，直接进入仓库根目录。从这里安装依赖并构建示例。

```sh
pnpm install --frozen-lockfile
pnpm build
```

**需要桌面窗口时**，在有图形桌面的计算机上再执行一次下面的命令。只用浏览器可以跳过。

```sh
pnpm --filter @noyau-example/desktop exec install-electron
```

## 在浏览器中写一条笔记 {#在浏览器接着编辑}

```sh
pnpm serve
```

打开终端打印的本机地址，默认是 `http://127.0.0.1:3210`。点击「新建」，标题填「换端试写」，正文填「写于浏览器」。点击「保存」，看到「已保存」后刷新页面，打开「换端试写」，正文应当还在。

## 在桌面接着编辑 {#在桌面写一条笔记}

在终端按 `Ctrl+C`，等到显示「已停服」。确认已经下载上面的 Electron 运行时，再执行以下命令。

```sh
pnpm desktop
```

在桌面窗口里打开「换端试写」，把正文改为「写于浏览器，续于桌面」。点击「保存」，看到「已保存」后关闭窗口，等终端回到命令提示符。

::: tip 为什么要先退出？
两端默认都使用当前用户主目录下的 `.noyau/notes`。同一时刻只有一个运行实例能打开这份资料。
:::

## 换一种界面

示例默认使用 Vue。退出正在运行的应用，在仓库根目录加上 `--ui=react` 启动 Server。

```sh
pnpm serve --ui=react
```

回到浏览器刷新页面。在 React 界面打开「换端试写」，就能看到最后一次保存的正文。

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
- <span id="导出完成后提醒-qq-好友和群"></span>[导出后发送 QQ 提醒](./extensions/push-qq-onebot.md#verify)

## 验证发布包

已有最终文件时，可以直接[按交付范围复验](./verification.md)，将每份文件的摘要、操作和读回值填入[验收记录](./acceptance-record.md)。要从源码构建示例包，请按运行端选择以下步骤。

- <span id="desktop-package"></span>[验收桌面发布包](./desktop-package.md)，核对从图标重开、应用内更新和回档。
- <span id="server-package"></span>[验收独立 Server 发布包](./server-package.md)，核对停服、更新和重启读回。
- [验证历史资料兼容性](./compatibility.md)，用新版读取旧目录和导出包。
