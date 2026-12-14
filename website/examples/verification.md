# 按交付范围复验

拿到产品发布包后，先复制[空白验收记录](./acceptance-record.md#blank)，再选择和你交付范围相符的示例。

- [只交付 Windows 桌面 App](#windows)。每种交付格式各验一遍。
- [在 Ubuntu 同时交付桌面 App 和独立 Server](#both)。分别验收两个包，再让它们轮流接管同一资料目录。

下面沿用[最小笔记](./notes.md)，假设产品名是 `notes`，从 1.3.0 升到 1.4.0。版本和文件名用于演示选包。实际复验请以自己的发布清单和迁移规则为准。只拿到源码时，可以先看[桌面包](./desktop-package.md)和 [Server 包](./server-package.md)的构建与验收步骤。

## 从清单找到下载文件 {#manifest}

1. 记下候选提交的完整 SHA、实测系统、架构和执行环境。从可信来源取得对应的 `manifest.json`。两端分别构建时，保留各自的清单和同目录下的原文件。
2. 用 `product`、`version`、`runtime`、`platform`、`arch`、`format` 选出每份文件。比对 `noyauVersion` 与产品锁定的精确版本，按 `file` 找到下载文件。把文件名、`sha256` 和本地实算摘要记在同一个代号下。
3. 每个组合都应恰好找到一份文件，摘要的 64 位十六进制数应逐位相同，字母大小写可忽略。缺文件、版本不符或摘要不符时先停下，记录差异。核对通过后，安装或解压刚才算过摘要的文件。保留原文件供升级和发布使用。

给每份文件一个代号。下文的 W1、W2、U1、U2 与[填写样例](./acceptance-record.md#filled)一一对应。每次启动都核对实际产品版本和页面显示的 Noyau 版本，记录入口、资料目录及读回的标题和正文。

## 示例一，只交付 Windows 桌面 App {#windows}

在本机 Windows 11 x64 上，筛选 `notes`、`1.4.0`、`desktop`、`windows`、`x64`。假设两种格式都交付，在下载目录用 PowerShell 分别计算摘要。只交付一种时只执行对应一行。

```powershell
Get-FileHash .\notes-1.4.0-desktop-windows-x64.zip -Algorithm SHA256
Get-FileHash .\notes-1.4.0-desktop-windows-x64.exe -Algorithm SHA256
```

| 文件 | 第一次打开 | 重开和回档用哪个入口 |
| --- | --- | --- |
| W1 · `zip` 免安装版 | 解压到新目录，双击 `notes\notes.exe` | 原路径的 `notes.exe`，在原位置升级 |
| W2 · `exe` 安装版 | 运行下载的安装包，完成安装 | 桌面上的 `notes` 快捷方式 |

每种格式使用独立的测试环境或用户，避免读到另一份包留下的资料。新建标题为文件代号的笔记，正文填「Windows 桌面复验」。点击「保存」，看到「已保存」后关闭窗口。双击上表的原入口，确认 1.4.0 读回相同的标题和正文。退出后，让 W1 和 W2 **各自**完成下面的升级和回档复验。

### 每份桌面包的升级和回档 {#desktop}

在单独的测试机或虚拟机快照中准备旧版，保留刚才验过的新版环境。用同格式 1.3.0 在原目录保存标题「升级」、正文「回档前」，记下实际路径和资料版本 v1。本例的迁移规则是在正文前加「新版正文：」，资料版本升为 v2。

从旧版主窗口点击「安装更新」，选择同格式 1.4.0 的可信清单。旧版应校验更新包、完成在途写入并退出。按以下顺序验证首次启动和重试。

1. 等资料迁移完成，用调试器把新版进程暂停在产品的 `upgrade.confirm()` 内，直到超过首次启动时限。保持升级程序运行。应自动恢复 1.3.0 和 v1，提示失败原因。从原图标重开，仍读到「回档前」。
2. 再次点击「安装更新」，让新版正常启动。核对 1.4.0、v2 和「新版正文：回档前」。将标题改为「新版保存」，保存后退出。从原图标重开，标题和迁移后的正文都应保留。

每次重开都要核对实际的 Electron 版本与对应清单的 `electronVersion`。最小笔记发布包可以在主窗口开发者工具的控制台运行以下代码，同时核对产品版本、资料目录和资料版本。

```js
const info = await fetch('/api/modules/desktop/info', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: 'null',
})
console.table((await info.json()).data)
```

**再单独做两轮中断。** 每轮恢复到升级前的旧版快照，重新从 App 发起升级。在测试机上跟踪图形入口拉起的升级进程。以 Noyau 生成的入口为例，选择命令行带 `--noyau-worker` 的进程，在 `@rain-noyau/core` 的 `launcher.js` 中定位 `programFiles()`，分别在 `replace()` 和 `cleanup()` 中按下表设断点。命中断点后强制结束本轮升级进程及其子进程，保留日志和磁盘状态，只从原图标重开。

::: warning 原图标能否恢复，取决于产品的启动入口
下表是验收目标。当前 `packDesktop()` 生成的图形入口直接打开 `current` 下的程序。若切换中断时 `current` 缺失，原图标无法启动。若清理回退程序时中断，普通重开也不会续清。自行提供固定入口的产品可在每次启动时调用 [launchProduct()](../guide/upgrade.md) 执行恢复。请按实际交付的入口记录结果。
:::

| 中断时点 | 重开后应看到什么 |
| --- | --- |
| 程序切换途中，在 `current` 移到 `.noyau-upgrade/previous` 后、`candidate` 移入 `current` 前中断 | 自动打开 1.3.0。原目录仍是 v1，「升级」的正文为「回档前」。再次打开保持旧版。 |
| 新版读回并确认、Noyau 记下升级成功后，关闭新版窗口。在升级程序开始删除 `.noyau-upgrade/previous` 时中断 | 打开 1.4.0。原目录为 v2，正文为「新版正文：回档前」。退出后 `.noyau-upgrade` 下的 `previous`、`packages` 和 `candidate` 均已清理。 |

在升级程序实际写入的程序目录核对这些路径。Ubuntu 使用当前用户的可更新副本，保留 `/opt` 中的原始文件。

两轮分别记录实际启动的版本和内容。窗口出现不足以判断升级成功。如果无法从原入口启动，记为失败，保留错误信息。未能命中中断时点就记为跳过并重验。自行启动程序副本、手动复原目录或仅模拟新版拒绝就绪，都无法证明原入口能从中断恢复。[升级与回档](../guide/upgrade.md)

## 示例二，在 Ubuntu 交付双端 {#both}

在同一台 Ubuntu 24.04 x64 计算机上，筛选 `notes`、`1.4.0`、`ubuntu`、`x64`、`tar.gz`。分别找到 `desktop`（U1）和 `server`（U2）。假设两份清单和包分别放在 `desktop/` 与 `server/`，从它们的上级目录执行以下命令。

```sh
sha256sum desktop/notes-1.4.0-desktop-ubuntu-x64.tar.gz
sha256sum server/notes-1.4.0-server-ubuntu-x64.tar.gz
```

### U1，桌面 App

核对 U1 后，确认 `/opt/notes` 尚不存在，请管理员按[桌面包解压要求](../guide/desktop-package.md)保留沙箱助手的权限。

```sh
sudo tar --extract --gzip --keep-old-files --same-permissions --directory /opt --file desktop/notes-1.4.0-desktop-ubuntu-x64.tar.gz
```

用普通用户从文件管理器打开 `/opt/notes/notes`。保存标题「U1」、正文「桌面复验」。等「已保存」后退出，从同一图形入口重开，核对 1.4.0 和两个字段。关闭 App，等进程退出。在独立的旧版快照中，用 U1 完成[桌面升级和回档](#desktop)，每次都从原图形入口重开。

### U2，独立 Server {#server}

回到刚才保存「U1」的用户，确认桌面 App 已退出。核对 U2 后，在可写目录解压。Server 的程序目录与桌面程序目录分开。以下各轮都在前台用同一条命令启动。

```sh
tar -xzf server/notes-1.4.0-server-ubuntu-x64.tar.gz
./notes/serve
```

打开终端打印的本机地址，默认是 `http://127.0.0.1:3210`。点击「新建」，保存标题「U2」、正文「服务复验」。看到「已保存」后按 `Ctrl+C`，等在途写入完成、目录释放并回到提示符。重新执行 `./notes/serve`，从本机页核对 1.4.0 和原笔记。再次停服，保留这个环境供双向交接使用。

为更新另备一个隔离环境，使用 1.3.0 的程序和独立的 v1 资料目录。只换解压位置仍会打开当前用户的 `~/.noyau/notes`，请勿指向新版资料。先运行旧版 `./notes/serve` 绑定目录，保存「升级」「回档前」。按 `Ctrl+C` 等待停服，保存整份旧版环境快照，每轮从这份快照开始。

把 U2 和清单放在旧版 `notes/` 旁的 `server/` 中。正常升级时，在原终端依次执行下面三条命令。`update` 返回后，`ss` 应没有输出。最后一条命令才启动服务。

```sh
./notes/update server/manifest.json
ss -ltnH 'sport = :3210'
./notes/serve
```

按下表分别改变一个条件。要复验中断，在调试器中跟踪 `update` 或 `serve` 启动的 `launcher.cjs`。准备更新时可在 `unpack()` 内暂停，清理时可在 `launcher.js` 的 `cleanup()` 内暂停。要在记下成功前中断，请在新版子进程的 `upgrade.js` 中，给 `commit()` 写入「成功」的语句设断点。命中后结束本轮命令和子进程，保留磁盘状态，再从原命令启动。

每轮记录端口、启动日志中的实际版本、原目录、资料版本和恢复结果。用本机产品页核对正文，或在另一个终端通过产品接口读取笔记。核对完毕后停服。

```sh
curl -fsS -H 'Content-Type: application/json' -d '{"title":"升级"}' http://127.0.0.1:3210/api/modules/notes/get
```

| 操作 | 通过条件 |
| --- | --- |
| 正常停服、更新、启动 | `update` 后端口关闭。`serve` 后监听原端口，1.4.0、v2，正文「新版正文：回档前」。 |
| 保持旧 Server 运行，另开终端执行 `update` | 提示占用并退出。原服务仍可读到 1.3.0 的「回档前」。 |
| 停服后让 1.3.0 的 App 持有同一 v1 目录，再执行 `update` | 提示占用，程序和资料不变。退出 App 后原命令仍启动 1.3.0，读回「回档前」。 |
| 在 `update` 解压更新包时中断，再运行 `serve` | 日志说明失败阶段，1.3.0 用原目录 v1 提供服务，读回「回档前」。 |
| 准备完成后，首次 `serve` 时把新版子进程暂停在 `upgrade.confirm()` 内直至超时，保持启动器运行 | 本次启动自动恢复 1.3.0 和 v1 并提供服务，读回「回档前」。 |
| 首次 `serve` 在产品确认就绪、写入成功记录前中断，重新执行 `serve` | 原命令恢复 1.3.0 和 v1，读回「回档前」。 |
| 记下成功后停服，在删除 `previous` 时中断，重新执行 `serve` | 续清回退副本和缓存。1.4.0、v2，读回「新版正文：回档前」。 |

### 让两端各接管一次 {#handoff}

回到同一用户下已验过的 U1 和 U2，核对两端使用同一实际目录（最小笔记默认为 `~/.noyau/notes`）。保持目录原位，等当前端退出后再启动另一端。每个方向单独填一行，两行都关联 U1 和 U2。

1. **App → Server**。从原图形入口新建「交接」，正文写「交接测试 A」。点击「保存」，看到「已保存」后退出 App。用 U2 的 `./notes/serve` 启动，在本机产品页打开「交接」。记录实测正文，预期为「交接测试 A」。
2. **Server → App**。在该页把同一条笔记的正文改为「交接测试 B」，保存并等「已保存」。按 `Ctrl+C`，看到「已停服」并回到提示符后，从 U1 原图形入口重开。记录实测正文，预期为「交接测试 B」。

## 复验历史资料与引用 CI {#history}

两种交付范围都按实际支持的读取路径选样本。保持测试产品和业务结构相同，只升级 Noyau。对所验的每个运行端分别做两次读取。

- **旧资料目录**。复制一份完整旧目录，用产品打开副本，从产品页核对样本附带的已知值。每次使用新副本。
- **旧导出包**。启动同一产品，给每个包一个新的空资料目录，导入后核对同样的已知值。加密包用样本随附的口令。

仓库的历史样本有专用的测试产品。在已构建的仓库根目录运行 `node --test tests/historical-compatibility.test.cjs`，需要 Electron、Chrome 和图形环境。例如 `tests/fixtures/history/samples.json` 中的 `v0.4.0/data`、`v0.4.0/notes.jsonl` 和 `v0.4.0/notes.gcm` 都应读回「第四版交接笔记」，正文是「保留换行和表情。」换行后接「第二行 🌱」。不要把该产品的包导入另一个产品。

如果候选的工作流会生成逐项验收记录，完整历史样本和通用故障场景可以引用**同一候选提交**已通过的 Windows x64 和 Ubuntu x64 CI。没有对应记录时，请在候选上逐项复验，不能借用其他提交的结果。以 Noyau 的 `dev` 分支为例，打开[双端基本读写](https://github.com/jellyrain/Noyau/actions/workflows/basic-read-write.yml)，下载两份 `notes-acceptance-<系统>-x64-<提交>-<尝试次数>`。核对两项作业均成功、两份 `acceptance.json` 中的 `commit` 都等于候选提交且 `passed` 均为 `true`。复制 `runUrl` 和对应的 `groups` 记录 `id`，保留预期值和实测值。PR 的试合并提交可能与最终候选不同。

[填完验收记录](./acceptance-record.md)后，逐文件检查必验项。同平台同架构交付双端时，还要检查两个方向的交接。CI 无法代替最终文件的现场复验。必验项失败、跳过或缺少记录时，暂停放行。发布后逐份重新下载核对 SHA-256，确认交付的就是验过的原文件。
