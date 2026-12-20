---
aside: false
---

<script setup>
import DocIndex from '../.vitepress/theme/DocIndex.vue'
</script>

# 示例

只想试一试？[下载记事页](./notepad.md)，无需克隆仓库。运行完整应用前，请先[准备示例项目](./notes.md#准备示例)。

<DocIndex label="筛选示例" placeholder="按功能或项目名筛选，如 Vue、分页、推送">

<section>

## 应用与页面

- [HTML 记事页 · 下载与运行](./notepad.md)
- [从页面读取应用名称](./product-entry.md)
- [接入 Vue 或 React 组件](./frontend.md)
- [限制手动检查的权限](./management.md)
- [局域网访问与手机验证](./lan-access.md)

</section>

<section>

## 模型与数据

- [保存和清空笔记](./save-data.md)
- [按日期和标题筛选、分页](./filter-data.md)
- [用唯一键去重和批量写入](./unique-keys.md)
- [记录多季剧集与未知集数](./series.md)
- [后台监听、缓存与恢复](./runtime.md)

</section>

<section>

## 完整应用

- [最小笔记 · 换端与编辑器切换](./notes.md)
- [添加主题、附件和共享访问](./features.md)
- [定时导出笔记](./note-export.md)
- [定时检查更新并提醒](./update-reminders.md)

</section>

<section>

## 扩展包 {#extensions}

- [定时任务、请求合并与换端接管](./extensions/tasks.md) · tasks
- [导出备份、预览和导入笔记](./extensions/transfer.md) · transfer
- [离线相册与附件原图](./extensions/attachments.md) · attachments
- [清理缓存并重建缩略图](./extensions/cache.md) · cache
- [主题选择器与跨页同步](./extensions/theme.md) · theme
- [换端后沿用列表排序](./extensions/settings.md) · settings
- [按模块排查本机警告](./extensions/logs.md) · logs
- [从一次检查导出诊断包](./extensions/diagnostics.md) · diagnostics
- [两端使用凭据与跨设备恢复](./extensions/credentials.md) · credentials
- [双端检查与下载更新](./extensions/updates.md) · updates
- [自定义渠道与可靠推送重试](./extensions/push.md) · push
- [点击桌面通知回到原窗口](./extensions/push-desktop.md) · push-desktop
- [QQ 官方机器人推送与绑定码](./extensions/push-qq-bot.md) · push-qq-bot
- [OneBot 推送 QQ 好友和群提醒](./extensions/push-qq-onebot.md) · push-qq-onebot
- [在桌面 App 选择安装时机](./extensions/desktop-update.md)
- [请求和响应示例](./extensions/requests.md)

</section>

<section>

## 打包与升级

- [打包桌面 App 与配置窗口](./pack-desktop.md)
- [打包 Server 与停服更新](./pack-server.md)
- [迁移旧笔记与失败重试](./migration.md)
- [验证升级和回档](./upgrade.md)

</section>

<section>

## 发布验证

- [验收桌面 App](./desktop-package.md)
- [验收独立 Server](./server-package.md)
- [验证历史资料兼容性](./compatibility.md)
- [按交付范围复验](./verification.md)
- [验收记录](./acceptance-record.md)

</section>

</DocIndex>
