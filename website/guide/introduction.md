# 什么是 Noyau？

Noyau 是基于 Node.js 和 TypeScript 的渐进式应用框架。你可以写一个笔记应用，在桌面窗口里保存笔记，退出后启动独立 Server，在浏览器里接着写。

**第一次使用？** 跟着[快速上手](./quick-start.md)从空目录创建应用。想先看看成品，可以直接[运行最小笔记](../examples/notes.md)。

## 两端如何共用一个产品？

两端都加载同一份**产品入口**。它告诉 Noyau 从哪里加载页面，以及页面可以调用哪些业务模块。

```js [product.cjs]
const { join } = require('node:path')

module.exports = {
  page: join(__dirname, 'ui'),
  modules: [],
}
```

只要 `ui` 里有 `index.html`，就能显示页面。需要保存笔记时，再把负责读写的模块放进 `modules`。两端的启动方式不同，页面调用模块的代码相同。

| 想在哪里打开 | 启动方式 | 页面显示在 |
| --- | --- | --- |
| 浏览器 | [serve()](../api/server.md#serve) | 默认本机地址 `http://127.0.0.1:3210` |
| 桌面 | [runDesktop()](../api/desktop.md#run-desktop) | Electron 主窗口 |

## 资料目录与换端 {#切换宿主后-资料在哪里}

启动时指定的**资料目录**用来保存产品数据。要在另一端读回这些数据，两个启动函数需要指向同一目录。在[快速上手](./quick-start.md)里，两个脚本都使用 `join(__dirname, 'data')`。目录 `data` 和页面目录 `ui` 并列。重新构建页面时，可以替换 `ui`，保留 `data`。

**同一时刻只有一个运行实例能打开这份资料。** 切换时，先退出当前实例，等它释放目录，再让另一端打开同一个目录。想让多台设备同时访问，可以只运行一个独立 Server，并[开启局域网访问](./lan-access.md)。

## 从哪里开始？

| 你想做什么 | 阅读顺序 |
| --- | --- |
| 从头做一个能保存文字的页面 | [快速上手](./quick-start.md) → [调用业务模块](./product-entry.md) → [保存与读取资料](./save-data.md) |
| 接入已有前端 | [指定页面目录](./product-entry.md#注册到产品入口) → [从页面发起调用](./product-entry.md#从页面读取应用名称) |
| 为应用增加功能 | [按功能选择扩展包](../extensions/index.md) |
| 把应用交给用户 | [打包桌面 App](./desktop-package.md) 或 [打包独立 Server](./server-package.md) |
| 发布新版，继续使用旧资料 | [迁移历史资料](./migration.md) · [升级与回档](./upgrade.md) |

查参数和返回值时，可以直接打开[核心 API 索引](../api/framework.md)。
