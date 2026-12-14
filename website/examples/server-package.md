# 验收独立 Server 发布包

用最小笔记验证解压启动、停服重开、更新与恢复。要为自己的产品打包，请看[打包独立 Server](../guide/server-package.md)。

## 构建与运行

先完成[准备示例](./notes.md#准备示例)。在仓库根目录执行验收命令，每次使用一个新输出目录。

验收脚本会打开无头浏览器，x64 使用 Chrome，Windows ARM64 使用 Edge。Ubuntu ARM64 上先在仓库根目录运行 `pnpm exec playwright-core install --only-shell chromium` 准备验收用的浏览器。验证桌面 App 占用时需要 Electron，在 Ubuntu 上还需要 `xvfb-run`。运行 Server 本身无需浏览器或图形桌面。

```sh
node tests/server-package.cjs dist/server
```

脚本将压缩包解压到临时目录，用包里的 `serve.cmd` 或 `serve` 从前台启动。它在 `127.0.0.1` 产品页把文件名写入标题，把「从本机入口重开」写入正文，看到「已保存」后发送 `Ctrl+C`。等 Server 报告「已停服」并退出后，脚本重新启动 Server，在新的浏览器页面读回这两个值。

脚本还会在 `updates/` 中打出验收用的 0.2.0 和 0.2.1 两个版本，执行[停服、更新和恢复](../guide/server-package.md#upgrade)。每次停服更新返回后，脚本会先检查原端口能否重新绑定，再从原命令启动并调用本机的 `notes/get`。

## 核对停服和更新结果

在 `dist/server` 中，`manifest.json` 记录文件名、版本和 SHA-256。打开压缩包同名的 `.json` 记录，检查实际系统、两次访问地址以及 `expected` 和 `actual`。两组标题和正文应完全相同。逐项查看 `upgrade.records` 中的端口、启动日志和读回值。

| 场景 | 预期结果 |
| --- | --- |
| Server 正在运行，或桌面 App 占用目录 | 更新命令提示占用。原版仍能读到「从本机入口重开」。 |
| 包校验失败、准备更新中断、新版拒绝就绪、记下成功前中断 | 从原目录读回原版正文、资料版本 v1。拒绝就绪时同一次启动就能提供旧版服务。 |
| 正常升级到 0.2.0 | 资料版本为 v2，读回「新版正文：从本机入口重开」。 |
| 升级到 0.2.1 后清理保护点时中断 | 重新启动 0.2.1，读回相同的新版正文和资料版本，回退程序和更新包缓存清理完毕。 |
| 在保存过程中按 Ctrl+C | 等保存完成后退出。再次启动可以读到「停服时保存的笔记」。 |

## 只生成压缩包

在仓库根目录运行 `node src/examples/server/pack.cjs dist/notes-server`。[核对摘要并解压](../guide/server-package.md)后，在解压位置运行 `.\notes\serve.cmd` 或 `./notes/serve`。默认使用当前用户主目录下的 `.noyau/notes` 和端口 `3210`。也可以在命令后依次指定资料目录和端口，例如 `./notes/serve ./notes-data 3211`。
