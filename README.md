<p align="center">
  <img src="assets/noyau.png" width="128" height="128" alt="Noyau 图标，两片叶子间的金色果核正在翻书">
</p>

<h1 align="center">Noyau</h1>

<p align="center">
  用同一套页面和业务逻辑，交付桌面 App 和独立 Server。
</p>

<p align="center">
  <a href="https://jellyrain.github.io/Noyau/">中文文档</a> ·
  <a href="website/guide/quick-start.md">快速上手</a> ·
  <a href="website/examples/notes.md">最小笔记</a> ·
  <a href="https://github.com/jellyrain/Noyau/releases">版本记录</a>
</p>

Noyau 是一个基于 Node.js 和 TypeScript 的渐进式应用框架。你可以先让用户在浏览器里编辑笔记，之后再提供桌面版。两个运行端加载同一份[产品入口](website/guide/product-entry.md)，读写同一个[资料目录](website/guide/introduction.md)。

只需要其中一端时，可以单独交付。页面可以用普通 HTML，也可以用 Vue、React 等前端框架构建。

## 在浏览器里写，在桌面上接着改

仓库里的[最小笔记](src/examples/notes)提供 Vue 和 React 两种编辑器。下面先用浏览器保存一条笔记，再从桌面读回来。

准备好 Git、Node.js 24.15.0 或更高版本和 pnpm 11.25.0。在终端运行以下命令。

```sh
git clone https://github.com/jellyrain/Noyau.git
cd Noyau
pnpm install --frozen-lockfile
pnpm build
pnpm serve
```

打开终端打印的地址，默认是 `http://127.0.0.1:3210`。点击「新建」，输入标题「周末计划」和正文「去图书馆」，点击「保存」。看到「已保存」后刷新页面，打开「周末计划」，正文应当还在。

在终端按 `Ctrl+C`，等到显示「已停服」。在有图形桌面的计算机上，继续在仓库根目录运行以下命令。

```sh
pnpm --filter @noyau-example/desktop exec install-electron
pnpm desktop
```

在桌面窗口打开「周末计划」，把正文改成「去图书馆还书」并保存。关闭窗口，等进程退出后运行 `pnpm serve --ui=react`。回到浏览器刷新页面，在 React 编辑器中打开这条笔记，就能看到「去图书馆还书」。

> 两端默认使用当前用户主目录下的 `.noyau/notes`。同一时刻只有一个运行实例能打开这份资料。要让多台设备同时访问，运行一个独立 Server 并[配置局域网访问](website/guide/lan-access.md)。

## 开发自己的应用

| 你想做什么 | 从这里开始 |
| --- | --- |
| 从空目录做一个记事页 | [打开第一个页面](website/guide/quick-start.md) → [调用业务模块](website/guide/product-entry.md) → [保存与读取资料](website/guide/save-data.md) |
| 接入已有前端 | [指定页面目录](website/guide/product-entry.md#注册到产品入口) · [前端调用与错误处理](website/api/client.md) |
| 从手动导出扩展到定时备份 | [从保存到定时导出](website/examples/note-export.md) · [按功能选择扩展包](website/extensions/index.md) |
| 查方法、参数和返回值 | [核心 API](website/api/framework.md) · [模型与集合](website/api/models.md) · [HTTP 端点](website/api/http/modules.md) |
| 把应用交给用户 | [打包桌面 App](website/guide/desktop-package.md) · [打包独立 Server](website/guide/server-package.md) · [逐文件复验](website/examples/verification.md) |
| 为已有用户升级 | [迁移历史资料](website/guide/migration.md) · [升级与回档](website/guide/upgrade.md) · [核对旧资料](website/examples/compatibility.md) |

## 许可证

[Apache License 2.0](LICENSE)
