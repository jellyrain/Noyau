import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitepress'

const starter = fileURLToPath(new URL('../starter/', import.meta.url))
const archive = 'hello-noyau.tgz'

function packStarter(output: string) {
  const files = ['package.json', 'product.cjs', 'notes.cjs', 'server.cjs', 'desktop.cjs', 'ui/index.html']
  return execFileSync('tar', ['-czf', output, ...files.map(file => 'hello-noyau/' + file)], { cwd: starter })
}

export default defineConfig({
  lang: 'zh-CN',
  title: 'Noyau',
  description: '查阅 Noyau 桌面与 Web 应用开发指南、API 签名、HTTP 端点、扩展包配置和可运行示例。',
  base: '/Noyau/',
  vite: {
    publicDir: fileURLToPath(new URL('../../assets/', import.meta.url)),
    plugins: [{
      name: 'noyau-starter',
      configureServer(server) {
        server.middlewares.use(server.config.base + archive, (_, res) => {
          res.setHeader('Content-Type', 'application/gzip')
          res.end(packStarter('-'))
        })
      },
    }],
  },
  buildEnd({ outDir }) {
    packStarter(join(outDir, archive))
  },
  themeConfig: {
    logo: '/noyau.png',
    nav: [
      { text: '使用指南', link: '/guide/introduction', activeMatch: '^/guide/' },
      { text: 'API 参考', link: '/api/framework', activeMatch: '^/api/' },
      { text: '扩展包', link: '/extensions/', activeMatch: '^/extensions/' },
      { text: '示例', link: '/examples/', activeMatch: '^/examples/' },
    ],
    sidebar: {
      '/guide/': [
        { text: '开始', items: [
          { text: '按用途查找', link: '/guide/introduction' },
          { text: '安装与启动', link: '/guide/quick-start' },
        ] },
        { text: '开发应用', items: [
          { text: '产品入口与业务模块', link: '/guide/product-entry' },
          { text: '前端接入', link: '/guide/frontend' },
          { text: '局域网访问', link: '/guide/lan-access' },
          { text: '操作权限', link: '/guide/management' },
        ] },
        { text: '读写数据', items: [
          { text: '模型与数据读写', link: '/guide/save-data' },
          { text: '筛选、排序与分页', link: '/guide/filter-data' },
          { text: '唯一键与批量写入', link: '/guide/unique-keys' },
        ] },
        { text: '打包与发布', items: [
          { text: '桌面 App 打包', link: '/guide/desktop-package' },
          { text: '独立 Server 打包', link: '/guide/server-package' },
          { text: '迁移历史资料', link: '/guide/migration' },
          { text: '升级与回档', link: '/guide/upgrade' },
        ] },
      ],
      '/api/': [
        { text: '开发应用', items: [
          { text: '全部 API 索引', link: '/api/framework' },
          { text: '产品入口与业务模块', link: '/api/product-entry' },
          { text: '模型与集合', link: '/api/models' },
          { text: '前端调用与错误处理', link: '/api/client' },
          { text: 'system 模块操作', link: '/api/system-access' },
        ] },
        { text: '启动与打包', items: [
          { text: '桌面 App', link: '/api/desktop' },
          { text: '独立 Server', link: '/api/server' },
        ] },
        { text: 'HTTP 端点', items: [
          { text: '业务模块请求', link: '/api/http/modules' },
          { text: '局域网访问', link: '/api/http/server-access' },
        ] },
        { text: '核心与扩展开发', items: [
          { text: '模块运行与快照', link: '/api/module-runtime' },
          { text: '资料迁移与会话', link: '/api/session' },
          { text: '程序升级与回档', link: '/api/launcher' },
        ] },
      ],
      '/extensions/': [
        { text: '扩展包', items: [{ text: '按功能选择', link: '/extensions/' }] },
        ...[
          { name: 'tasks', text: '定时执行后台任务' },
          { name: 'transfer', text: '导出与导入资料' },
          { name: 'attachments', text: '离线查看附件' },
          { name: 'cache', text: '清理缓存' },
          { name: 'theme', text: '切换主题' },
          { name: 'settings', text: '管理自定义设置' },
          { name: 'logs', text: '筛选本机日志' },
          { name: 'diagnostics', text: '导出脱敏诊断包' },
          { name: 'credentials', text: '管理凭据' },
          { name: 'updates', text: '检查和下载更新' },
          { name: 'push', text: '发送推送' },
          { name: 'push-desktop', text: '桌面通知' },
          { name: 'push-qq-bot', text: 'QQ 官方机器人' },
          { name: 'push-qq-onebot', text: 'QQ 提醒 · OneBot' },
        ].map(({ name, text }) => ({
          text,
          link: `/extensions/${name}/`,
          collapsed: true,
          items: [
            { text: 'API 参考', link: `/extensions/${name}/api` },
            ...(name === 'updates' ? [{ text: '在桌面安装更新', link: '/extensions/updates/desktop' }] : []),
            ...(name === 'push-qq-onebot' ? [] : [
              { text: 'HTTP 端点', link: `/extensions/${name}/http` },
            ]),
          ],
        })),
      ],
      '/examples/': [
        { text: '示例', items: [{ text: '按用途查找示例', link: '/examples/' }] },
        { text: '应用与页面', items: [
          { text: 'HTML 记事页 · 下载与运行', link: '/examples/notepad' },
          { text: '从页面读取应用名称', link: '/examples/product-entry' },
          { text: '接入 Vue 或 React 组件', link: '/examples/frontend' },
          { text: '限制手动检查的权限', link: '/examples/management' },
          { text: '局域网访问与手机验证', link: '/examples/lan-access' },
        ] },
        { text: '模型与数据', items: [
          { text: '保存和清空笔记', link: '/examples/save-data' },
          { text: '按日期和标题筛选、分页', link: '/examples/filter-data' },
          { text: '用唯一键去重和批量写入', link: '/examples/unique-keys' },
          { text: '记录多季剧集与未知集数', link: '/examples/series' },
          { text: '后台监听、缓存与恢复', link: '/examples/runtime' },
        ] },
        { text: '完整应用', collapsed: true, items: [
          { text: '最小笔记 · 换端与编辑器切换', link: '/examples/notes' },
          { text: '添加主题、附件和共享访问', link: '/examples/features' },
          { text: '定时导出笔记', link: '/examples/note-export' },
          { text: '定时检查更新并提醒', link: '/examples/update-reminders' },
        ] },
        { text: '扩展包', collapsed: true, items: [
          { text: '定时任务、请求合并与换端接管', link: '/examples/extensions/tasks' },
          { text: '导出备份、预览和导入笔记', link: '/examples/extensions/transfer' },
          { text: '离线相册与附件原图', link: '/examples/extensions/attachments' },
          { text: '清理缓存并重建缩略图', link: '/examples/extensions/cache' },
          { text: '主题选择器与跨页同步', link: '/examples/extensions/theme' },
          { text: '换端后沿用列表排序', link: '/examples/extensions/settings' },
          { text: '按模块排查本机警告', link: '/examples/extensions/logs' },
          { text: '从一次检查导出诊断包', link: '/examples/extensions/diagnostics' },
          { text: '两端使用凭据与跨设备恢复', link: '/examples/extensions/credentials' },
          { text: '双端检查与下载更新', link: '/examples/extensions/updates' },
          { text: '自定义渠道与可靠推送重试', link: '/examples/extensions/push' },
          { text: '点击桌面通知回到原窗口', link: '/examples/extensions/push-desktop' },
          { text: 'QQ 官方机器人推送与绑定码', link: '/examples/extensions/push-qq-bot' },
          { text: 'OneBot 推送 QQ 好友和群提醒', link: '/examples/extensions/push-qq-onebot' },
          { text: '在桌面 App 选择安装时机', link: '/examples/extensions/desktop-update' },
          { text: '请求和响应示例', link: '/examples/extensions/requests' },
        ] },
        { text: '打包与升级', collapsed: true, items: [
          { text: '打包桌面 App 与配置窗口', link: '/examples/pack-desktop' },
          { text: '打包 Server 与停服更新', link: '/examples/pack-server' },
          { text: '迁移旧笔记与失败重试', link: '/examples/migration' },
          { text: '验证升级和回档', link: '/examples/upgrade' },
        ] },
        { text: '发布验证', collapsed: true, items: [
          { text: '验收桌面 App', link: '/examples/desktop-package' },
          { text: '验收独立 Server', link: '/examples/server-package' },
          { text: '验证历史资料兼容性', link: '/examples/compatibility' },
          { text: '按交付范围复验', link: '/examples/verification' },
          { text: '验收记录', link: '/examples/acceptance-record' },
        ] },
      ],
    },
    socialLinks: [{ icon: 'github', link: 'https://github.com/jellyrain/Noyau' }],
    outline: { label: '本页目录', level: [2, 3] },
    docFooter: { prev: '上一页', next: '下一页' },
    sidebarMenuLabel: '菜单',
    returnToTopLabel: '回到顶部',
    darkModeSwitchLabel: '外观',
    lightModeSwitchTitle: '切换到浅色模式',
    darkModeSwitchTitle: '切换到深色模式',
    search: {
      provider: 'local',
      options: {
        _render(src, env, md) {
          if (env.relativePath.startsWith('examples/') && env.relativePath !== 'examples/index.md') return ''
          const html = md.render(src, env)
          return env.frontmatter?.search === false ? '' : html
        },
        miniSearch: {
          searchOptions: {
            boost: { title: 6, titles: 1, text: 1 },
            boostDocument(id, _term, fields) {
              const overview = Array.isArray(fields?.titles) && !fields.titles.length
              if (id.includes('/examples/')) return overview ? 0.5 : 0.1
              if (id.includes('/api/') && !overview) return 1.4
              if (id.includes('/guide/')) return overview ? 1.8 : 1.3
              if (id.includes('/extensions/') && id.includes('/#') && overview) return 1.6
              return 1
            },
          },
          options: {
            tokenize(text, fieldName) {
              if (!fieldName && text.trim()) {
                text = text.trim()
                  .replace(/^(?:如何使用|怎么用|怎样使用|如何|怎么|怎样)\s*/, '')
                  .replace(/^(?:Noyau|快速上手|快速开始|入门)$/i, '') || '安装与启动'
              }
              const words = new Intl.Segmenter('zh-CN', { granularity: 'word' })
              return Array.from(words.segment(text.replace(/[./]/g, ' ')))
                .filter(word => word.isWordLike)
                .map(word => word.segment)
            },
          },
        },
        translations: {
          button: { buttonText: '搜索文档', buttonAriaLabel: '搜索文档' },
          modal: {
            displayDetails: '显示详情',
            resetButtonTitle: '清除搜索',
            backButtonTitle: '返回',
            noResultsText: '找不到相关内容',
            footer: { selectText: '选择', navigateText: '切换', closeText: '关闭' },
          },
        },
      },
    },
  },
})
