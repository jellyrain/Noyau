# 为候选提交填写验收记录

从[发布流程](release.md)确认交付范围。框架首版发布 `core`、`extension-contract`、`desktop`、`server`、`transfer`、`tasks`、`theme`、`push` 和 `push-qq-onebot` 九个包。最小笔记用于验收。只发布框架时，保留 `scripts/release/products.json` 中的空数组，现场记录的 `files` 和 `handoffs` 也填空数组。后续版本从候选提交的 `src/packages/*/package.json` 核对所有非私有的 `@rain-noyau/*` 包。每个包都须出现在两个 x64 平台的版本记录和 npm 原件清单中。OneBot 渠道仍须按下文验收。

## 先声明要交付的产品文件

有随版本交付的产品时，在候选提交里写入 `scripts/release/products.json`。每个目标对应一份最终文件。下例中产品只在 Windows x64 交付两种桌面格式。

```json
[
  {
    "product": "journal",
    "version": "2.0.0",
    "previous": "1.5.0",
    "targets": [
      { "runtime": "desktop", "platform": "windows", "arch": "x64", "format": "zip", "artifact": "journal-windows-x64" },
      { "runtime": "desktop", "platform": "windows", "arch": "x64", "format": "exe", "artifact": "journal-windows-x64" }
    ]
  }
]
```

`artifact` 是产品构建作业在同一次「框架包发布」候选运行中上传的 Actions 产物名。产品接入时在候选工作流中提供该作业。产物根目录放打包器生成的 `manifest.json` 和原文件，多个格式可以共享一份清单。构建使用的 Noyau 版本要与候选的框架包版本一致。从这份产物取文件到目标环境验收。Windows x64 也要在本地 Windows 11 上验收从该次运行下载的原件。日常检查中的旧 Electron 测试包和 `updates/` 不参与交付。

| platform | arch | 实测 system 与 runner | desktop 格式 | server 格式 |
| --- | --- | --- | --- | --- |
| windows | x64 | Windows 11，`local` | zip、exe 可任选或都选 | zip |
| windows | arm64 | Windows 11，`windows-11-arm` | zip、exe 可任选或都选 | zip |
| ubuntu | x64 | Ubuntu 24.04，`ubuntu-24.04` | tar.gz | tar.gz |
| ubuntu | arm64 | Ubuntu 24.04，`ubuntu-24.04-arm` | tar.gz | tar.gz |

## 在候选提交上收集证据

`dist/evidence.json`、标签附注和 Release 记录中的内容会公开。仅填写可公开的测试数据。用一致的代号脱敏好友、群和本机路径，去除日志中的凭据。不要填入服务地址、token 或私人会话内容。

从 `git rev-parse HEAD` 取得完整 SHA。用 `gh run list --workflow release.yml --branch codex/release-X.Y.Z --event push` 找到对应运行编号。等全部作业成功。若候选作业失败，修复后重新跑整批，避免跨尝试混用产物。使用下方结构填写现场记录，示例中的 0、空字符串和空数组须按实测填写。

```json
{
  "commit": "",
  "run": 0,
  "qq": {
    "commit": "",
    "environment": "",
    "product": "",
    "noyauVersion": "",
    "records": []
  },
  "files": [],
  "handoffs": []
}
```

### QQ 真实会话

按[最小笔记的四条消息](../website/extensions/push-qq-onebot/index.md#verify)核对真实好友和群会话。`qq.commit` 与顶层相同。`environment` 写实测系统、架构和 OneBot 环境，`product` 填最小笔记版本，`noyauVersion` 填精确框架版本。`records` 分别填写 `desktop/friend`、`desktop/group`、`server/friend`、`server/group`。每条都记录导出时刻和可辨文本。下例只示范一行。

```json
{
  "id": "desktop/friend",
  "operation": "桌面导出后在指定好友会话核对正文，换到 Server 查询编号",
  "expected": "桌面 App 已导出 1 条记录 · 好友 A · 2026-12-01T10:00:00Z",
  "actual": "桌面 App 已导出 1 条记录 · 好友 A · 2026-12-01T10:00:00Z",
  "status": "passed",
  "receipt": "渠道已接受",
  "message_id": "101",
  "afterHandoff": "101",
  "copies": 1
}
```

`actual` 填从会话读到的正文，`afterHandoff` 填另一端查到的消息编号，`copies` 填该消息在会话中的实际条数。受控服务测试和成功回执都不能代替现场核对。每项操作写明 `operation`、事先约定的 `expected` 与实测 `actual`，用字符串记录。结论 `status` 按实际填写 `passed`、`failed` 或 `skipped`。仅通过且预期与实测相同才能放行。

### 逐份核对实际入口与升级

按[逐文件复验步骤](../website/examples/verification.md)操作。在 `files` 中为每份文件复制清单对应的一项，包含 `product`、`version`、`runtime`、`platform`、`arch`、`format`、`file`、`noyauVersion` 和 `sha256`。现场核对版本和文件摘要。再给该项补充下列字段。示例只列一次保存，实际须填完该格式的所有场景。

```json
{
  "commit": "",
  "environment": { "system": "Windows 11", "runner": "local", "arch": "x64" },
  "entry": "Desktop/journal.lnk",
  "records": [
    { "id": "save", "operation": "安装后从桌面快捷方式保存并重开", "version": "2.0.0", "expected": "正文 A", "actual": "正文 A", "status": "passed" }
  ]
}
```

`commit` 填候选 SHA，`entry` 填实际使用的原路径程序、安装快捷方式、图形入口或启动命令。每轮 `version` 填实际启动的产品版本。预期和实测应包含资料版本和读回内容。Server 文件另填数字 `port`，每条记录附上 `log` 字符串，保留实际版本、端口、目录和恢复结果。

| 适用范围 | id | 从原入口核对的结果 |
| --- | --- | --- |
| 两端 | save | 安装或解压后保存，关闭并重开，读回本次保存的内容 |
| 两端 | rollback | 新版首次启动失败，恢复到 previous 和原资料 |
| 两端 | upgrade | 正常升级，读回新版资料。Server 先停服，运行 update 后查端口，再 serve。记录布尔值 `listeningAfterUpdate`，应为 false |
| 两端 | cleanup | 成功后中断清理，重开仍为新版，续清完成 |
| desktop | switch | 切换程序中断，从原图标打开旧版和原资料 |
| server | running、held | 运行中或 App 占用目录时分别更新，提示占用且旧版仍可用 |
| server | prepare、restart | 分别中断更新准备、首次启动记录成功前的进程，重开恢复旧版 |

同一产品、版本、平台和架构交付双端时，每对最终文件在 `handoffs` 中填两个方向。两条都要有 `commit`、写入方文件全名 `from`、读取方文件全名 `to`、相同的资料目录 `directory`、`operation`、`expected`、`actual` 和 `status`。写入方确认「已保存」后退出，再从另一端读回。反向时改写成不同内容并交换文件名。

## 演练与反查

在仓库根目录执行 `node --test tests/release.test.cjs`。测试只在临时 Git 仓库和模拟 GitHub 服务中操作。失败、跳过、缺记录、原件被替换都应阻止放行。成功路径先标记候选，再合并并上传原件，下载不符时重试仍须失败。

发布后用 `gh release download vX.Y.Z --dir dist/download` 重新下载。对每份文件用 `Get-FileHash -Algorithm SHA256` 或 `sha256sum` 复算，按完整文件名和摘要在 `acceptance.json` 中查找。框架包查 `packages`，产品查 `manifest`、`files` 和 `handoffs`。顶层 `commit` 应等于 `git rev-parse 'vX.Y.Z^{commit}'`。`url` 指向候选运行，`x64` 保留两份完整记录，`qq` 保留会话核对结果。用标签附注的 `digest` 复核 `acceptance.json` 自身的 SHA-256。
