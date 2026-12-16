# 发布流程（`dev → main`）

## 引用同一提交的双 x64 验收

推送到 `dev` 或向 `dev`、`main` 提 PR 时，「双端基本读写」在 Windows Server 2025 x64 和 Ubuntu 24.04 x64 上各运行一次完整测试。PR 验证试合并提交。发布分支还会由「框架包发布」在候选本身调用同一套验收。引用 `dev` 上的候选提交时，请打开该提交对应的运行，核对两个平台的 `commit` 都等于候选提交的完整 SHA。

| 必跑组 | 核对内容 |
| --- | --- |
| 同源页面与任务 | 两端分别在最小笔记产品页保存，由任务调用手动导出操作，换端导入空目录并读回标题和正文。 |
| 独占与双向交接 | 用别名争用资料目录，确认占用提示。持有端强退后，另一端读回已保存的笔记。 |
| 保存与任务中断 | 提交途中强退，原端和接管端都读回完整笔记。任务中断后按原标识核对安全重试和任务结果待确认。 |
| 局域网与临时 key | 未验证访客不能导出或触发任务。验证后可以导出，Server 重启后旧 key 和浏览器授权失效。 |
| 旧样本导入与迁移 | 两端分别打开每份历史目录副本、导入每个旧包。清缓存后停用任务和主题，在多步迁移和恢复中先后强退，核对 v1 的笔记、原始附件、设置、待执行任务标识、主题和未分类附件。 |
| 升级与回档 | 产品确认就绪后同时尝试保存笔记、选择主题和触发到期任务。成功记录写入前强退，重开应为旧版本、旧内容且任务未执行。升级成功后再保存，重开应为新版、新内容且任务只执行一次。 |

Windows 同时运行至多两个测试文件，减少发布演练中的 Git 进程与双端验收争用资源。保留全部测试及各自的超时限制。

在运行页面下载两份 `notes-acceptance-<系统>-x64-<提交>-<尝试次数>` 产物。每份 `acceptance.json` 顶层记录提交、执行环境、产品版本、锁定和实际使用的框架版本及本次运行链接 `runUrl`。这些信息适用于 `groups` 下的每条记录。按 `id` 区分运行端、方向或历史样本，逐项核对操作、预期值和实测值。只有两项作业都成功、两份记录的 `passed` 都为 `true` 时，才可在验收清单中引用对应的运行链接。最终文件仍须逐份验收。

任一测试失败、取消、跳过、标为待办，或缺少必跑记录时，作业失败。合并前检查 `windows-2025 x64 · 最小笔记` 和 `ubuntu-24.04 x64 · 最小笔记`。要由 GitHub 自动阻止合并，仓库管理员需在目标分支的规则中将这两项设为必需状态检查。工作流本身不会修改分支规则。

本地复验时，在已构建且有 Electron 和 Chrome 的仓库根目录运行 `node tests/acceptance.cjs`。Ubuntu 无显示器时用 `xvfb-run -a --server-args="-screen 0 1280x1024x24 -noreset" node tests/acceptance.cjs`，让 Xvfb 在相邻两次桌面启动之间保持运行。结果写入 `dist/acceptance.json`，本地的 `runUrl` 为空。

## 最小笔记的独立 Server 包验收

「双端基本读写」在四个目标环境分别构建并解压独立 Server 包。Ubuntu 上只有占用资料目录的桌面 App 使用 Xvfb，Server 全程在无图形界面的终端运行。Windows 11 ARM64、Ubuntu 24.04 x64 和 ARM64 的压缩包、清单和逐文件记录保存在 `notes-server-*` 工作流产物中。Windows Server x64 只做日常检查。

最终 Windows x64 包在本地 Windows 11 x64 上验收。使用已构建的仓库、Electron 和 Chrome，在仓库根目录运行 `node tests/server-package.cjs dist/server x64`，每次指定一个新的输出目录。按[最小笔记验收步骤](../website/examples/server-package.md)核对每份压缩包的 SHA-256、系统和架构、产品与框架版本、启动入口、本机地址和重启读回值。逐轮核对 `upgrade.records` 中的端口、实际版本、恢复结果和笔记，确认准备更新后端口保持关闭。交付时使用已验收的原文件。`updates/` 中的候选包只用于验收。

## 最小笔记的桌面包验收

「双端基本读写」在 Windows 和 Ubuntu 运行桌面打包验收。Windows 11 ARM64、Ubuntu 24.04 x64 和 ARM64 的作业将验过的文件、清单和逐文件记录保留在对应的 `notes-desktop-*` 工作流产物中。Windows Server x64 用于日常检查，最终 Windows x64 文件在本地 Windows 11 x64 验收，兼容目标为 Windows 10 22H2。

在已构建的仓库根目录按[最小笔记验收步骤](../website/examples/desktop-package.md)操作，输出目录须为新路径。Ubuntu 24.04 上由管理员解压到 `/opt` 以保留 Electron 沙箱助手的权限，再由普通用户打开图形入口。核对每份文件的 SHA-256 和对应记录中的入口、预期值与实测值。交付时使用验过的原文件。最小笔记用于验收，框架的 npm 发布流程见下文。

每种格式都要验证新版首次启动失败时自动回退、再次升级成功和保存后从原图标重开。保留 `updates/` 中的候选文件和清单，核对逐文件记录中 `update` 的摘要及 `upgrade` 中的实测结果。回退后应使用旧 Electron 读到原内容，升级成功后应使用新 Electron 读到迁移结果和新写入。

验收脚本通过 Electron 写入的 `DevToolsActivePort` 连接窗口。文件尚未出现或写入期间被短暂占用时，脚本会在原启动时限内继续等待。进程提前退出、等待超时或其他读取错误仍会使验收失败。

跨版本验收用 Electron 44.10.2 的官方发行归档构建旧版测试包，新版使用工作区锁定的 Electron。工作流按系统和架构下载旧归档，`tests/fixtures/pack-previous.cjs` 在解压前验证 SHA-256。更换基线时，同步更新工作流、测试版本及四份官方摘要。不要把旧版测试包作为正式产品交付。

在 Windows 11 x64 上使用已构建的仓库，打开根目录的 PowerShell，指定一个未使用过的输出目录执行以下命令。归档只用于生成测试包，不会改动工作区安装的 Electron。

```powershell
curl.exe -fsSL --retry 3 --create-dirs https://github.com/electron/electron/releases/download/v44.10.2/electron-v44.10.2-win32-x64.zip -o dist/electron-44.zip
node tests/desktop-package.cjs dist/desktop-cross x64 dist/electron-44.zip
```

检查 `dist/desktop-cross` 下的 `.zip.json` 和 `.exe.json`。两次回退读回的 `actual.electronVersion` 应为 `44.10.2`，首次启动成功与新版保存后重开的实测版本应等于 `update.electronVersion`。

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

标出本次将首次通过 OIDC 直接发布的包，包括上次通过 npm 待审区首发的包。发布 PR 验收通过、准备合并时，逐包[核对发布授权](#核对-npm-发布授权)。

## 确认后准备候选

按用户的修改更新清单。确认后，在干净的工作区运行 `git switch -c <发布分支> <S>`。框架包使用 `codex/release-<版本>`，仅更新文档站使用 `codex/docs-<主题>`。用 `git rev-parse HEAD` 确认起点等于 `S`。仅在新分支上移除清单中排除的已跟踪文件，`dev` 继续保留它们。

**只发文档时**，在发布分支上按以下顺序裁剪。

1. 从仓库根目录运行 `git diff --no-renames --name-status <M>`，对照清单逐项核对新增、修改和删除的路径。对每个清单外的差异路径运行 `git restore --source=<M> --staged --worktree -- <路径>`。这样可以还原开发分支的 CI 改动、包清单和锁文件，同时保留发布分支从 `S` 开始的历史。
2. 对清单内的文件用 `git diff <M> -- <路径>` 核对具体段落，将清单外的改动恢复到 `M` 的内容。例如，同一页同时有新说明和开发版本号时，保留批准的说明，把安装命令对齐本次沿用的正式版本。清单列出的删除项也计入最终差异。

**发布框架包时**，按清单统一框架包版本、包间依赖、示例锁定的框架版本、锁文件和公开文档中的安装示例，确认[实际交付范围](release-evidence.md)。

提交后，用 `git merge-base --is-ancestor <S> HEAD` 核对来源，用 `git diff --name-status <M> HEAD` 和 `git diff <M> HEAD` 核对范围与内容。运行 `git ls-tree -r --name-only HEAD -- docs AGENTS.md GLOSSARY.md` 核对默认排除项，默认情况下输出应为空。开 PR 前和合并前都要刷新远端引用。若 `main` 已移动，更新 `M` 并重新核对来源和差异。需要重选 `S` 或调整范围时，将更新后的清单交给用户确认。

仅更新文档站时，直接向 `main` 提 PR，正文记录 `S` 的完整提交号。确认最新提交的文档构建和适用的双端验收都通过后，把 PR 链接交给用户合并。无需生成发布标签或 npm 包。

### 框架包候选验收

向 `dev` 提 PR 时，「框架包发布」也会打包并在 Windows 和 Ubuntu x64 的独立 npm 项目中运行读写测试。这个阶段只验证安装后的行为，不创建标签或发布包。开发 PR 的产物不能用于正式发布。

独立项目只复制示例和测试，没有仓库的 `src/packages/` 目录。参与验收的示例应在自己的 `package.json` 中声明依赖，并按包名加载框架。准备脚本会去掉示例依赖版本中的 `workspace:` 前缀，由 npm 从本次打包的文件解析框架包。多季示例的导入测试会核对嵌套 JSON、空值、字符串数组和未导出字段的默认值。

推送发布分支后，「框架包发布」在同一提交运行双端验收并为每个可发布的框架包生成一份 `.tgz`。Windows 和 Ubuntu x64 分别在独立 npm 项目中安装这批文件，运行笔记读写和导入导出测试。记录这次运行的编号。此时的发布分支头就是要打标签的候选，后续更改任何文件都需重新验收。

### 验收通过后打标签

从候选工作树根目录执行。保留一份从 `dev` 查看的[验收记录填写说明](release-evidence.md)，内部文档不进入发布分支。把现场记录放在 `dist/evidence.json`。只发布框架包时，填写候选提交号 `commit` 和运行编号 `run`，将 `files` 和 `handoffs` 设为空数组。OneBot 由自动化测试验证，无需发送真实消息或提交会话记录。每次使用新的输出目录，先检查再打标签。

```sh
node scripts/release/candidate.mjs check dist/evidence.json dist/checked
node scripts/release/candidate.mjs tag dist/evidence.json dist/approved
git push origin refs/tags/vX.Y.Z
```

1. `check` 从 GitHub Actions 下载原件并核对记录。查看 `dist/checked/acceptance.json`、`manifest.json` 和对应文件。必验项失败、跳过、缺失或候选不符时停止，修复先回到 `dev`。不推送标签，不合入 `main`。
2. `tag` 重做全部检查，在干净的候选提交上创建本地附注标签。标签包含现场记录、运行编号、尝试次数与汇总文件的 SHA-256。先检查可公开内容，再把命令中的 `vX.Y.Z` 替换为实际版本并推送标签。不要移动已有标签。推送标签本身不会发布。
3. 向 `main` 提 PR，正文列出完整的 `dev` 提交号、候选提交号、标签和运行链接。用 `<!-- release-notes -->` 与 `<!-- /release-notes -->` 包住确认的变更说明。把 PR 链接交给用户。在分支规则中将「候选标签与逐文件验收」及两个 x64 作业设为必需检查。核对 npm 发布授权和所有必验项后，由用户用 **Create a merge commit** 合并。试合并与实际合并都必须以标签提交为第二父提交，且文件树完全一致。压缩或变基合并会中断发布。

## 合并后发布与重试

记录发布 PR 实际合入 `main` 的提交号，立即[把正式版历史接回 dev](#sync-dev)，同时按发布类型核对交付。**交付验收通过，且远端分支核验得到 `N 0`，才算发布完成。**

- **文档站**　按实际合入的提交号找到 `main` 推送触发的「项目文档」运行。确认 Pages 部署成功后，打开清单中的正式站入口核对内容、链接和跳转。
- **框架包**　确认标签指向验收过的候选提交，该提交是实际合并提交的第二父提交，两者的文件树相同。按下列步骤核对 npm 包和 GitHub Release。含公开文档改动时，同时验收文档站。

1. 推送到 `main` 时，「框架包发布」核对本次合并的父提交和文件树。仅改动 `website/`、`README.md` 或文档工作流时跳过发布。作业按附注标签重新下载候选运行的文件和记录，重验所有条件及汇总摘要，保存在本次运行的 `verified-*` 产物中。此阶段不构建。保留候选运行的全部产物直至交付完成。
2. 按包名、版本和完整性摘要核对 npm，已一致的跳过，缺失的补发，内容不同则停止。发布后下载公开包再次校验。
3. 为既有标签创建 GitHub Release 草稿，附上发布 PR 中确认的说明、全部 npm 原件、声明交付的产品原件和两份 JSON。逐份下载核对 SHA-256 后公开，再从公开版本下载全部附件复算。核对作业日志中每份文件的实算摘要。缺件、多件或内容不同都不能记为交付成功。重试只补传草稿缺失的文件，已公开的版本也会重新下载核验。发现冲突先保留现场并排查，禁止用新构建覆盖。

新包首发使用仓库 Secret `NPM_STAGE_TOKEN` 上传到 npm 待审区。维护者在 npm 的 Staged Packages 批准后，CI 下载公开的包并核对校验值。等待审批超时或作业中断时，在原运行中选择 **Re-run failed jobs** 以复用已验收的文件。

### 核对 npm 发布授权

后续版本由 GitHub Actions 通过 OIDC 直接发布。每个包单独授权。按 [npm 的过期规则](https://github.blog/changelog/2026-10-02-unvalidated-npm-trusted-publishing-configurations-now-expire/)，新建 Trusted Publisher 后，必须在 **48 小时内**通过这条授权成功发布一次。验证成功后，即使长期没有发版，授权也不会因闲置过期。使用 `NPM_STAGE_TOKEN` 上传并由维护者批准的首发无法验证这条授权。

等到该包下一版准备合并时，再打开 npm 包页面的 **Settings → Trusted Publisher**。已有有效授权的包保留原配置。缺少授权时，选择 **Add trusted publisher → GitHub Actions**，所有者填 `jellyrain`，仓库填 `Noyau`，工作流文件名填 `release.yml`，Environment 留空，允许 `npm publish`。

如果 `submit` 作业在 `npm publish` 时报 `ENEEDAUTH`，从失败命令确认包名，检查该包及同批首次直接发布的其他包。遇到 `Expired` 时，只删除已过期的授权记录，按上述步骤重建。回到原工作流运行，选择 **Re-run failed jobs**。CI 会复用已验收的文件，跳过版本和校验值都一致的包，继续发布剩余包。

<a id="sync-dev"></a>

## 把正式版历史接回 dev

即使选定的开发改动已经全部上线，也要把 `main` 实际合入的提交接回 `dev`。

1. 运行 `git fetch origin dev main`。如果 `git merge-base --is-ancestor origin/main origin/dev` 退出码为 0，直接做最后一步核验。
2. 从最新 `origin/dev` 切临时同步分支。逐项核对正式版相对选定开发提交的改动，以及发布期间进入两端的修复。合并 `origin/main` 时保留开发分支的内部文档、开发版本号和这期间的新工作。即使 Git 自动完成合并，也要检查文件树，避免把发布分支上的删除带回开发分支。若已逐项证实正式版的全部有效改动都在 `dev` 中，可用 `git merge --no-ff -s ours origin/main` 记录父提交，并验证该合并提交的文件树与合并前相同。
3. 将同步分支提 PR 到 `dev`。验收通过后使用 GitHub 的 **Create a merge commit** 合并，以保留 `main` 的祖先关系。压缩或变基合并会丢失这条父提交关系。
4. 再次获取远端两分支。运行 `git rev-list --left-right --count origin/dev...origin/main`，结果应为 `N 0`。左侧是开发分支独有的提交数，右侧是正式分支独有的提交数。
