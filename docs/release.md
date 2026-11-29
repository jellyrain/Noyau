# 发布流程（`dev → main`）

## 准备发布清单

收到用户指令 `dev -> main 提 pr` 时，先给用户一份包含以下内容的清单，供用户修改或确认。

- 选定的 `dev` 提交、最近一次成功发布的 GitHub Release 标签，以及本次面向使用者的变更。首次发布时标明首发。
- 以上个正式版本为基准建议本次版本号，说明理由和使用者需要做的调整。
- 本次发布的所有 `@rain-noyau/*` 框架包及其统一版本。按当前工作区发现可发布包，标出新增包。最小笔记只用于验收。
- 将进入 `main` 的改动及默认排除的根目录路径 `docs/`、`GLOSSARY.md`、`AGENTS.md`。仅对发布 PR 应用此规则。若 `main` 已跟踪这些路径，在清单中列出删除项。
- 面向使用者的手册位于 `website/`，随对应的框架改动合入 `main`。首次发布文档前，在仓库 Settings → Pages → Build and deployment 将 Source 设为 **GitHub Actions**。合入后由「项目文档」工作流部署。
- Windows 和 Ubuntu 验收项目、预期的 npm 包版本及 GitHub Release 标签 `vX.Y.Z`。

## 确认后提 PR

用户修改清单时更新清单。用户确认后，按选定的 `dev` 提交准备仓库内的临时分支 `codex/release-<版本>`，应用排除规则，统一框架包版本及包间依赖，再向 `main` 开 PR 并返回链接。PR 正文用 `<!-- release-notes -->` 与 `<!-- /release-notes -->` 包住确认的变更说明。两项平台验收均通过后，由用户合并。

发布包验收在独立的 npm 项目中运行。测试和夹具从对应示例的 `package.json` 解析 `@rain-noyau/*` 依赖。两个平台均运行笔记读写和导入导出测试，核对磁盘写满、保存或导出中断、空目录导入后的笔记和附件。

## 合并后发布与重试

该发布 PR 合并后，CI 应按以下顺序发布。

1. 从实际合入 `main` 的提交为每个待发布包生成 `.tgz`，记录包名、版本和校验值。在 Windows 和 Ubuntu 上分别用这批文件安装最小笔记的框架依赖，验证桌面 App 和独立 Server 均可读写。
2. 两个平台都通过后，将验收过的原文件发布到 npm。中断后，用同批文件重试，按包名、版本和校验值核对 npm 上已有的包。一致则跳过，缺失则补发。校验值不同则停止并报告包名和版本。
3. 全部包在 npm 上核验通过后，为实际合入的提交公开 GitHub Release，附上已确认的版本标签和变更说明。正式版本记录在 `main` 和该标签上，`dev` 保留开发版本号。

新包首发使用仓库 Secret `NPM_STAGE_TOKEN` 上传到 npm 待审区。维护者在 npm 的 Staged Packages 批准后，CI 下载公开的包并核对校验值。等待审批超时或作业中断时，在原运行中选择 **Re-run failed jobs** 以复用已验收的文件。

后续版本在各包设置中将 GitHub 仓库 `jellyrain/Noyau` 的 `release.yml` 配置为 Trusted Publisher，并允许 `npm publish`。CI 用 OIDC 直接发布这些包。
