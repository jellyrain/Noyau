无论使用哪种语言编写的技能，都用中文与用户交流，包括提问、进度更新和最终答复。

需要搭建或调整开发环境（如配置运行时、创建虚拟环境、修改环境变量），或安装、升级、卸载依赖包时，请给出执行目录和具体步骤（含所需命令），交由用户执行。

## Agent skills

### Issue tracker

在 GitHub Issues 发布规格、创建或读取工单时，按 `docs/agents/issue-tracker.md` 操作。

### Triage labels

分诊议题时，按 `docs/agents/triage-labels.md` 选择对应的 GitHub 标签。

### Domain docs

本仓库采用单一上下文布局。探索代码或提出设计变更前，按 `docs/agents/domain.md` 查阅术语表和相关架构决策。

## 开发约定

- 日常基于 `dev` 开发，功能和修复 PR 合入 `dev`，稳定后再合入 `main`。
- 实现工单从 `dev` 建独立分支，测试、审查通过后提交并推送。PR 正文写 `Refs #<工单编号>`，返回 PR 链接，由用户关闭工单。
- 每个 PR 都必须同步更新与改动对应的文档。用法、行为和 API 变更更新 `website/`，开发和发布流程变更更新对应的仓库文档。
- 公开文档沿用 [Vue 3 中文文档](https://cn.vuejs.org/guide/introduction)的写法。指南围绕读者要完成的任务，给出可运行的示例和预期结果。API 参考列出签名、参数和返回值。
- 收到 `dev -> main 提 pr` 时，按[发布流程](docs/release.md)列清单，用户确认后建 PR。调整或排查发布 CI 也查此文档。
- 提交遵循 Conventional Commits，如 `fix: 修复导入失败`。类型用小写英文，摘要和可选正文用中文。
- 源码默认不写注释。优先用清晰的命名和结构表达意图，只有设计原因、约束或边界条件仍难以从代码看出时，才补充必要的注释。
