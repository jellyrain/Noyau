# 安装与启动

开发环境需要 **Node.js 24.15.0 或更高版本**。在项目根目录按运行方式选择依赖。两端共用的模型、模块类型和浏览器客户端由 `@rain-noyau/extension-contract` 提供。

## 安装依赖 {#创建项目}

::: code-group

```sh [独立 Server]
pnpm add --save-exact @rain-noyau/server@0.8.0 @rain-noyau/extension-contract@0.8.0
```

```sh [桌面 App]
pnpm add --save-exact @rain-noyau/desktop@0.8.0 @rain-noyau/extension-contract@0.8.0
pnpm add -D --save-exact electron@45.5.0
pnpm exec install-electron
```

:::

同时支持两端时，安装两组依赖。打包时运行端的依赖版本须与实际使用的版本一致。

## 启动入口 {#files}

<span id="指定产品入口"></span>

两端都要传入[产品入口](./product-entry.md)和资料目录 `directory`。<span id="写一个页面"></span>产品入口的 `page` 指向含 `index.html` 的[前端目录](./frontend.md)，`modules` 列出已注册的业务模块。

### 独立 Server {#在浏览器里打开}

用 `node <入口文件>` 执行调用 [serve(product, directory, port?, options?)](../api/server.md#serve) 的脚本。返回的 `url` 是本机访问地址，默认端口为 `3210`，传 `0` 自动分配端口。停服时等待 `close()` 完成。

### 桌面 App {#在桌面窗口打开}

用 `pnpm exec electron <入口文件>` 执行主进程脚本。在 Electron 就绪前调用 [runDesktop(product, directory, options?)](../api/desktop.md#run-desktop)，成功后得到主窗口 `BrowserWindow`。

## 启动问题

| 现象 | 检查项 |
| --- | --- |
| 提示资料目录正在使用 | 退出占用同一目录的实例。关闭浏览器标签页不会停止 Server，启用托盘后关窗也可能继续驻留 |
| 浏览器打不开 | 使用 `serve()` 实际返回的地址。其他设备访问需要开启[局域网共享](./lan-access.md) |
| 页面空白或资源找不到 | 检查 `page` 和静态资源路径，使用构建工具时先生成[构建产物](./frontend.md) |

[示例 · 下载并运行记事页](../examples/notepad.md)
