---
aside: false
search: false
---

<script setup>
import DocIndex from '../.vitepress/theme/DocIndex.vue'
</script>

# API 参考 {#核心-api}

<DocIndex label="筛选 API" placeholder="按方法、用途或路径筛选，如 get、分页、/api/server">

<section>

## 页面和业务模块 {#方法与类型}

- [ProductEntry](./product-entry.md#product-entry) 指定页面和模块
- [ProductModule](./product-entry.md#product-module) 注册业务模块
- [Operation](./product-entry.md#operation) 定义读写操作
- [managementAccess](./product-entry.md#management-access) 设置管理权限
- [callOperation()](./client.md#call-operation) 从页面调用操作
- [watchOperation()](./client.md#watch-operation) 订阅查询结果
- [OperationError](./client.md#operation-error) 处理请求失败

</section>
<section>

## 定义模型

- [defineModel()](./models.md#define-model) 声明字段和业务唯一键
- [json()](./models.md#json) 存储嵌套对象和数组
- [nullable()](./models.md#nullable) 允许空值
- [use()](./models.md#use-model) 获取集合
- [objectRef()](./models.md#object-ref) 定位一条记录
- [InvalidDraft](./models.md#invalid-draft) 拒绝无效输入

</section>
<section>

## 读写记录 · collection {#读写记录}

- [get()](./models.md#get) 查询、筛选、排序和分页
- [count()](./models.md#count) 统计总数
- [create()](./models.md#create) 新建记录
- [update()](./models.md#update) 修改匹配记录
- [remove()](./models.md#remove) 删除匹配记录
- [upsert()](./models.md#upsert) 按键新建或更新
- [insertIgnore()](./models.md#insert-ignore) 跳过重复记录
- [batch()](./models.md#batch) 批量保存

</section>
<section>

## 启动与打包

- [serve()](./server.md#serve) 启动独立 Server
- [packServer()](./server.md#pack-server) 打包独立 Server
- [Server 更新命令](./server.md#commands) 停服并升级
- [runDesktop()](./desktop.md#run-desktop) 启动桌面 App
- [window](./desktop.md#window) 设置窗口和标题栏
- [tray](./desktop.md#tray) 设置托盘和后台驻留
- [packDesktop()](./desktop.md#pack-desktop) 打包桌面 App
- [桌面产品工厂](./desktop.md#desktop-update) 安装更新

</section>
<section>

## 局域网访问 · system

- [getAccess](./system-access.md#get-access) 读取访问设置
- [setAccess](./system-access.md#set-access) 开关局域网访问
- [getAccessUrls](./system-access.md#get-access-urls) 获取分享地址
- [issueKey](./system-access.md#issue-key) 生成临时 key
- [verifyAccess](./system-access.md#verify-access) 验证访客

</section>
<section>

## HTTP 端点

- [POST /api/modules/:module/:operation](./http/modules.md#call-operation) 调用业务操作
- [GET /api/modules/:module/:operation](./http/modules.md#observe) 订阅读取结果
- [GET /api/server/access](./http/server-access.md#get-access) 读取访问设置
- [POST /api/server/access](./http/server-access.md#set-access) 修改访问设置
- [GET /api/server/urls](./http/server-access.md#urls) 获取分享地址
- [POST /api/server/key](./http/server-access.md#key) 生成临时 key
- [POST /api/server/verify](./http/server-access.md#verify) 验证访客

</section>
<section>

## 模块与扩展开发

- [ModuleAction](./module-runtime.md#module-actions) 分步提交
- [ModuleRuntime](./module-runtime.md#module-background) 执行后台任务
- [createCacheCleanup()](./module-runtime.md#create-cache-cleanup) 清理缓存
- [ModelSnapshot](./module-runtime.md#snapshot-models) 跨模块复制资料
- [afterRestore](./module-runtime.md#after-restore) 整理恢复后的记录

</section>
<section>

## 迁移与会话

- [migration](./session.md#migration) 迁移历史资料
- [openProduct()](./session.md#open-product) 打开资料目录
- [session.handle()](./session.md#handle) 处理请求
- [session.startHost()](./session.md#start-host) 启动运行端
- [session.startBackground()](./session.md#start-background) 启动后台工作
- [session.confirmUpgrade()](./session.md#confirm-upgrade) 确认升级
- [session.close()](./session.md#close) 释放资料目录

</section>
<section>

## 升级与回档

- [UpgradeDeclaration](./launcher.md#upgrade-declaration) 声明升级检查
- [bindProductDirectory()](./launcher.md#bind-product-directory) 绑定资料目录
- [launchProduct()](./launcher.md#launch-product) 启动或切换程序

</section>

<section>

## 扩展包

- [createTasksModule()](../extensions/tasks/api.md#createtasksmodule) 后台任务与执行计划 · [HTTP](../extensions/tasks/http.md)
- [createTransferModule()](../extensions/transfer/api.md#create-transfer-module) 备份导出与导入 · [HTTP](../extensions/transfer/http.md)
- [createAttachmentsModule()](../extensions/attachments/api.md#createattachmentsmodule) 附件与离线原件 · [HTTP](../extensions/attachments/http.md)
- [createCacheModule()](../extensions/cache/api.md#createcachemodule) 缓存容量与清理 · [HTTP](../extensions/cache/http.md)
- [createThemeModule()](../extensions/theme/api.md#createthememodule) 主题切换与同步 · [HTTP](../extensions/theme/http.md)
- [createSettingsModule()](../extensions/settings/api.md#create-settings-module) 自定义设置 · [HTTP](../extensions/settings/http.md)
- [createLogsModule()](../extensions/logs/api.md#create-logs-module) 本机日志 · [HTTP](../extensions/logs/http.md)
- [createDiagnosticsModule()](../extensions/diagnostics/api.md#create-diagnostics-module) 诊断包 · [HTTP](../extensions/diagnostics/http.md)
- [createCredentialsModule()](../extensions/credentials/api.md#createcredentialsmodule) 凭据存储与迁移 · [HTTP](../extensions/credentials/http.md)
- [createUpdatesModule()](../extensions/updates/api.md#createupdatesmodule) 检查与下载更新 · [HTTP](../extensions/updates/http.md)
- [createPushModule()](../extensions/push/api.md#createpushmodule) 即时发送与可靠推送 · [HTTP](../extensions/push/http.md)
- [createDesktopChannel()](../extensions/push-desktop/api.md#createdesktopchannel) 桌面通知 · [HTTP](../extensions/push-desktop/http.md)
- [createQQBotChannel()](../extensions/push-qq-bot/api.md#createqqbotchannel) QQ 官方机器人 · [HTTP](../extensions/push-qq-bot/http.md)
- [createOneBotChannel()](../extensions/push-qq-onebot/api.md#createonebotchannel) QQ 提醒与 OneBot v11 · [HTTP](../extensions/push/http.md)

</section>
<section>

## 任务、备份与推送

- [every()](../extensions/tasks/api.md#every) 按间隔触发任务
- [tasks.list](../extensions/tasks/api.md#tasks-list) 查询执行结果
- [TaskContext.report()](../extensions/tasks/api.md#report) 报告业务阶段和进度
- [tasks.detail](../extensions/tasks/api.md#tasks-detail) 按任务标识查询每次执行的经过
- [tasks.sourcePlans](../extensions/tasks/api.md#source-plans) 核对同一任务的来源计划
- [tasks.cancel](../extensions/tasks/api.md#tasks-cancel) 请求正在运行的任务停止
- [taskHistoryFields()](../extensions/tasks/api.md#task-history-fields) 备份任务记录
- [transfer.export](../extensions/transfer/api.md#export) 导出备份
- [transfer.preview](../extensions/transfer/api.md#preview) 预览导入影响
- [transfer.exportCredentials](../extensions/transfer/api.md#export-credentials) 导出凭据
- [transfer.cancelImport](../extensions/transfer/api.md#cancel-import) 取消导入
- [transfer.import](../extensions/transfer/api.md#import) 导入资料
- [registerPush()](../extensions/push/api.md#register-push) 登记可靠推送
- [listTaskPushIds()、getPushSourceTask()](../extensions/push/api.md#source) 在任务与可靠推送之间双向查询
- [pushHistoryFields()](../extensions/push/api.md#history-fields) 备份推送历史
- [clearPushHistory()](../extensions/push/api.md#clear-history) 清理推送历史
- [receiveVerifiedEvent()](../extensions/push-qq-bot/api.md#receive-event) 接收 QQ 事件

</section>
<section>

## 主题、缓存与凭据

- [watchTheme()](../extensions/theme/api.md#watchtheme) 订阅主题变化
- [selectTheme()](../extensions/theme/api.md#selecttheme) 保存主题选择
- [attachmentUrl()](../extensions/attachments/api.md#attachmenturl) 获取附件地址
- [cache.withFile()](../extensions/cache/api.md#cache-withfile) 读取或生成缓存
- [credentials.status()](../extensions/credentials/api.md#credentials-status) 查询凭据状态
- [credentials.resolve()](../extensions/credentials/api.md#credentials-resolve) 按引用取得凭据

</section>
<section>

## 推送渠道

- [sendPush()](../extensions/push/api.md#sendpush-与-listpushrecords) 发送消息
- [listPushRecords()](../extensions/push/api.md#sendpush-与-listpushrecords) 查询发送记录
- [listPushChannels()](../extensions/push/api.md#managed) 查看可用渠道
- [configurePushChannel()](../extensions/push/api.md#managed) 配置目标
- [setPushChannelEnabled()](../extensions/push/api.md#managed) 启用或停用渠道
- [testPushConnection()](../extensions/push/api.md#managed) 测试连接
- [sendTestPush()](../extensions/push/api.md#managed) 发送测试消息

</section>
<section>

## 应用更新

- [manifestSource()](../extensions/updates/api.md#manifestsource-与-githubreleases) 读取更新清单
- [githubReleases()](../extensions/updates/api.md#manifestsource-与-githubreleases) 使用 GitHub Releases
- [updates.downloaded()](../extensions/updates/api.md#updates-downloaded) 读取下载结果

</section>

<section>

## 扩展模块 HTTP 端点

路径为 `/api/modules/:module/:operation`。选择模块查看请求和响应。
- [tasks](../extensions/tasks/http.md#plans) 执行计划与任务 · listPlans、createPlan、updatePlan、pausePlan、enablePlan、deletePlan、run
- [updates](../extensions/updates/http.md) 检查和安装更新 · check、download、status、install
- [credentials](../extensions/credentials/http.md) 管理凭据 · set、remove、status、list
- [push](../extensions/push/http.md) 投递与查询 · send、list、clearHistory、channels、configure、setEnabled、testConnection、testSend
- [attachments](../extensions/attachments/http.md#保存和读取) 保存和读取附件 · save、read
- [cache](../extensions/cache/http.md) 读写缓存设置 · stats、setCapacity、clear
- [theme](../extensions/theme/http.md) 读取和切换主题 · current、select
- [settings](../extensions/settings/http.md) 读写和重置自定义设置 · get、set、resetData、resetLocal、resetDesktop、resetServer
- [logs](../extensions/logs/http.md) 记录和筛选本机日志 · write、list
- [diagnostics](../extensions/diagnostics/http.md) 导出脱敏诊断包 · export
- [transfer](../extensions/transfer/http.md) 备份 · export、exportCredentials、preview、cancelImport、import

</section>

</DocIndex>
