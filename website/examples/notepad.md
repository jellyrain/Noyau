<script setup>
import { withBase } from 'vitepress'
</script>

# 记事页 · 在浏览器和桌面之间切换

用 Noyau 做一个记事页。先在浏览器里写一段文字，保存后刷新页面，再试试从桌面 App 读回它。桌面端可以稍后再装。

准备好 **Node.js 24.15.0 或更高版本** 和 **pnpm**。已有前端项目？可以直接[接入 Vue 或 React](./frontend.md)。

## 1. 新建项目并安装依赖 {#创建项目}

<a class="starter-download" :href="withBase('/hello-noyau.tgz')" download>下载记事页示例 ↓</a>

解压后，进入含有 `package.json` 的 `hello-noyau` 目录。在终端依次运行以下命令，安装依赖并启动独立 Server。

```sh
pnpm install
node server.cjs
```

打开终端打印的地址，默认是 `http://127.0.0.1:3210`。看到「我的记事页」和「可以编辑」就可以开始了。请保持终端运行。

::: details 如何解压或从空目录开始？
在下载目录中运行 `tar -xzf hello-noyau.tgz`，然后执行 `cd hello-noyau`。

如果想从空目录开始，先创建 `hello-noyau` 和其中的 `ui` 目录。把[下面的源码](#files)按文件名分别保存，再在 `hello-noyau` 中执行上面的两条命令。只用浏览器时可以跳过 `desktop.cjs`。
:::

## 2. 在浏览器保存第一条笔记 {#在浏览器里打开}

1. 在输入框里写下「周六去图书馆」。按钮旁会显示「尚未保存」。
2. 点击**保存**，等提示变成「已保存」，再刷新页面。刚写的文字还在。
3. 在终端按 `Ctrl+C` 停止独立 Server。再运行 `node server.cjs`，刷新页面，仍能读到「周六去图书馆」。

笔记保存在项目的 `data` 目录里。试着换一个浏览器打开同一地址，看看它能读到什么。

## 3. 在桌面接着写（可选） {#在桌面窗口打开}

在运行 Server 的终端按 `Ctrl+C`，等命令提示符重新出现。在同一个项目目录中安装桌面端并启动。

```sh
pnpm add --save-exact @rain-noyau/desktop@0.8.0
pnpm add -D --save-exact electron@45.5.0
pnpm exec install-electron
pnpm exec electron desktop.cjs
```

在桌面窗口里把正文改成「周六去图书馆还书」并保存。关闭窗口，等应用退出，再运行 `node server.cjs`。刷新浏览器，你会看到改过的正文。

::: tip 提示「资料目录正在使用」？
同一时刻只有一个运行实例可以打开 `data`。切换时要退出上一个实例，关掉浏览器标签页后 Server 仍在运行。要让多台设备同时编辑，可以让它们[访问同一个 Server](./lan-access.md)。
:::

## 这些文件是怎么配合的？ {#files}

桌面 App 和独立 Server 都加载 `product.cjs`。这份**产品入口**把 `ui` 下的页面和 `notes` 模块放在一起。

<<< ../starter/hello-noyau/product.cjs{js} [product.cjs]

点击「保存」时，页面把正文发给 `notes` 模块的 `save` 操作。刷新页面时，`read` 操作读回上次保存的文字。切换下方标签可以查看示例里的完整文件。

<span id="写一个页面"></span>

::: code-group
<<< ../starter/hello-noyau/notes.cjs{js} [notes.cjs]
<<< ../starter/hello-noyau/ui/index.html{html} [ui/index.html]
:::

<span id="指定产品入口"></span>

两个启动脚本都把 `data` 作为**资料目录**。换端后能读到同一条笔记，靠的就是这个目录。

::: code-group
<<< ../starter/hello-noyau/server.cjs{js} [server.cjs]
<<< ../starter/hello-noyau/desktop.cjs{js} [desktop.cjs]
<<< ../starter/hello-noyau/package.json [package.json]
:::

## 下一步

- [给页面添加一个按钮](./product-entry.md)，调用自己写的业务操作。
- [保存与读取资料](./save-data.md)，看看笔记如何写入，再试着清空它。
- [运行完整的笔记应用](./notes.md)，体验多条笔记、附件和主题切换。
