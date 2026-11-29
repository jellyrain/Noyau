# 发布流程（`dev → main`）

## 准备发布清单

运行 `git fetch origin dev main`。用 `git rev-parse origin/main` 记录当前正式分支的完整提交号，以下记为 `M`。从已合入 `dev`、验收通过的提交中选定本次发布来源，记录其完整提交号 `S`。下文命令中的 `<M>`、`<S>` 均替换为对应提交号。

切分支前，两项检查都须返回 0。

| 检查 | 退出码为 1 时 |
| --- | --- |
| `git merge-base --is-ancestor <S> origin/dev` | 该提交尚未进入远端 `dev`。先完成开发 PR，或重新选择已验收的提交。 |
| `git merge-base --is-ancestor <M> <S>` | 如果 `origin/dev` 已包含 `M`，重新选择包含本次变更和 `M` 的开发提交。否则先[把正式版历史接回 dev](#sync-dev)，再选提交。 |

把 `S`、`M`、面向使用者的变更和准备进入 `main` 的文件范围交给用户确认。默认排除根目录的 `docs/`、`GLOSSARY.md`、`AGENTS.md`。若 `M` 已跟踪这些路径，在清单中列出将删除的文件。其余清单按发布类型填写。

- **只发文档**　列出沿用的正式版本、批准更新的页面及其资源，以及上线后要打开的正式站入口。首次部署时，在仓库 Settings → Pages → Build and deployment 将 Source 设为 **GitHub Actions**。
- **发布框架包**　列出最近一次成功发布的 GitHub Release 标签（首次发布标明首发）、建议的新版本及理由、使用者需要做的调整。按 `S` 的源码列全可发布的 `@rain-noyau/*` 包，标出新增包、统一的 npm 版本和预期标签 `vX.Y.Z`。列出配套的 `website/` 改动和 Windows、Ubuntu 验收项目。最小笔记仅用于验收。

## 确认后提 PR

用户确认清单后，在干净的工作区运行 `git switch -c <发布分支> <S>`。框架包使用 `codex/release-<版本>`，仅更新文档站使用 `codex/docs-<主题>`。用 `git rev-parse HEAD` 确认起点等于 `S`。仅在新分支上移除清单中排除的已跟踪文件，`dev` 继续保留它们。

**只发文档时**，在发布分支上按以下顺序裁剪。

1. 从仓库根目录运行 `git diff --no-renames --name-status <M>`，对照清单逐项核对新增、修改和删除的路径。对每个清单外的差异路径运行 `git restore --source=<M> --staged --worktree -- <路径>`。这样可以还原开发分支的 CI 改动、包清单和锁文件，同时保留发布分支从 `S` 开始的历史。
2. 对清单内的文件用 `git diff <M> -- <路径>` 核对具体段落，将清单外的改动恢复到 `M` 的内容。例如，同一页同时有新说明和开发版本号时，保留批准的说明，把安装命令对齐本次沿用的正式版本。清单列出的删除项也计入最终差异。

**发布框架包时**，按清单统一框架包版本、包间依赖、锁文件和公开文档中的安装示例。

提交发布分支的改动后，用 `git merge-base --is-ancestor <S> HEAD` 核对来源，用 `git diff --name-status <M> HEAD` 和 `git diff <M> HEAD` 核对最终范围与内容。默认排除项用 `git ls-tree -r --name-only HEAD -- docs AGENTS.md GLOSSARY.md` 核对，输出应为空。开 PR 前和交付合并前都刷新远端引用。若 `main` 已移动，把新提交记为 `M`，重新核对来源和差异。需要重选 `S` 或调整发布范围时，把更新后的清单交给用户确认。

向 `main` 开 PR，在正文记录 `S` 的完整提交号。框架发版 PR 用 `<!-- release-notes -->` 与 `<!-- /release-notes -->` 包住确认的变更说明。核对 **PR 最新提交**的文档构建和所有适用的合并前作业均已成功，包括 Windows、Ubuntu 上的基本读写和发布包验收。新增提交后重新核对。将通过验收的 PR 链接交给用户合并。

发布包验收在独立的 npm 项目中运行。测试和夹具从对应示例的 `package.json` 解析 `@rain-noyau/*` 依赖。两个平台均运行笔记读写和导入导出测试，核对磁盘写满、保存或导出中断、空目录导入后的笔记和附件。

## 合并后发布与重试

用户合并后，记录该 PR 实际合入 `main` 的提交号。立即开始[回同步](#sync-dev)，同时按发布类型核对交付。**交付验收通过，且远端分支核验得到 `N 0`，才算发布完成。**

- **文档站**　按实际合入的 SHA 找到 `main` 推送触发的「项目文档」运行。确认 Pages 部署作业成功，再打开清单中的正式站入口，核对新内容、链接或跳转。
- **框架包**　确认清单中的每个包均已在 npm 公开且下载校验通过，GitHub Release 已公开，并且对应标签指向实际合入的 SHA。清单含公开文档改动时，也完成文档站验收。

框架包发布 PR 合并后，CI 应按以下顺序发布。

1. 从实际合入 `main` 的提交为每个待发布包生成 `.tgz`，记录包名、版本和校验值。在 Windows 和 Ubuntu 上分别用这批文件安装最小笔记的框架依赖，验证桌面 App 和独立 Server 均可读写。
2. 两个平台都通过后，将验收过的原文件发布到 npm。中断后，用同批文件重试，按包名、版本和校验值核对 npm 上已有的包。一致则跳过，缺失则补发。校验值不同则停止并报告包名和版本。
3. 全部包在 npm 上核验通过后，为实际合入的提交公开 GitHub Release，附上已确认的版本标签和变更说明。正式版本记录在 `main` 和该标签上，`dev` 保留开发版本号。

新包首发使用仓库 Secret `NPM_STAGE_TOKEN` 上传到 npm 待审区。维护者在 npm 的 Staged Packages 批准后，CI 下载公开的包并核对校验值。等待审批超时或作业中断时，在原运行中选择 **Re-run failed jobs** 以复用已验收的文件。

后续版本在各包设置中将 GitHub 仓库 `jellyrain/Noyau` 的 `release.yml` 配置为 Trusted Publisher，并允许 `npm publish`。CI 用 OIDC 直接发布这些包。

<a id="sync-dev"></a>

## 把正式版历史接回 dev

1. 运行 `git fetch origin dev main`。如果 `git merge-base --is-ancestor origin/main origin/dev` 退出码为 0，直接做最后一步核验。
2. 从最新 `origin/dev` 切临时同步分支。逐项核对正式版相对选定开发提交的改动，以及发布期间进入两端的修复。合并 `origin/main` 时保留开发分支的内部文档、开发版本号和这期间的新工作。即使 Git 自动完成合并，也要检查文件树，避免把发布分支上的删除带回开发分支。若已逐项证实正式版的全部有效改动都在 `dev` 中，可用 `git merge --no-ff -s ours origin/main` 记录父提交，并验证该合并提交的文件树与合并前相同。
3. 将同步分支提 PR 到 `dev`。验收通过后使用 GitHub 的 **Create a merge commit** 合并，以保留 `main` 的祖先关系。压缩或变基合并会丢失这条父提交关系。
4. 再次获取远端两分支。运行 `git rev-list --left-right --count origin/dev...origin/main`，结果应为 `N 0`。左侧是开发分支独有的提交数，右侧是正式分支独有的提交数。
