import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitepress'

export default defineConfig({
  lang: 'zh-CN',
  title: 'Noyau',
  description: 'Noyau 是支持按需扩展的渐进式应用框架。桌面 App 和独立 Server 共用同一份产品入口。',
  base: '/Noyau/',
  vite: {
    publicDir: fileURLToPath(new URL('../../assets/', import.meta.url)),
  },
  themeConfig: {
    logo: '/noyau.png',
    nav: [
      { text: '指南', link: '/guide/introduction', activeMatch: '^/guide/' },
      { text: '核心 API', link: '/api/framework', activeMatch: '^/api/' },
      { text: '扩展包', link: '/extensions/', activeMatch: '^/extensions/' },
      { text: '示例', link: '/examples/notes', activeMatch: '^/examples/' },
    ],
    sidebar: {
      '/guide/': [
        { text: '开始使用', items: [
          { text: '什么是 Noyau？', link: '/guide/introduction' },
          { text: '快速上手', link: '/guide/quick-start' },
          { text: '从页面调用业务模块', link: '/guide/product-entry' },
          { text: '保存与读取资料', link: '/guide/save-data' },
          { text: '筛选与分页', link: '/guide/filter-data' },
        ] },
        { text: '访问与分发', items: [
          { text: '配置局域网访问', link: '/guide/lan-access' },
          { text: '打包桌面 App', link: '/guide/desktop-package' },
          { text: '打包独立 Server', link: '/guide/server-package' },
        ] },
        { text: '更新与维护', items: [
          { text: '迁移历史资料', link: '/guide/migration' },
          { text: '升级与回档', link: '/guide/upgrade' },
        ] },
      ],
      '/api/': [
        { text: '开发应用', items: [
          { text: '核心 API 索引', link: '/api/framework' },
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
          { name: 'attachments', text: '离线附件 · Attachments' },
          { name: 'cache', text: '可重建缓存 · Cache' },
          { name: 'transfer', text: '导入与导出 · Transfer' },
          { name: 'tasks', text: '后台任务 · Tasks' },
          { name: 'theme', text: '主题选择 · Theme' },
          { name: 'credentials', text: '凭据管理 · Credentials' },
          { name: 'updates', text: '在线更新 · Updates' },
          { name: 'push', text: '推送渠道 · Push' },
          { name: 'push-desktop', text: '桌面通知' },
          { name: 'push-qq-bot', text: 'QQ 官方机器人' },
          { name: 'push-qq-onebot', text: 'QQ 提醒 · OneBot' },
        ].map(({ name, text }) => ({
          text,
          collapsed: true,
          items: [
            { text: '安装与接入', link: `/extensions/${name}/` },
            { text: 'API 参考', link: `/extensions/${name}/api` },
            ...(name === 'push-qq-onebot' ? [] : [
              { text: 'HTTP 端点', link: `/extensions/${name}/http` },
            ]),
          ],
        })),
      ],
      '/examples/': [
        { text: '最小笔记', items: [
          { text: '运行示例与换端编辑', link: '/examples/notes' },
          { text: '从保存到定时导出', link: '/examples/note-export' },
          { text: '试用局域网和扩展包', link: '/examples/features' },
        ] },
        { text: '检查更新', items: [
          { text: '定时检查更新并提醒', link: '/examples/update-reminders' },
        ] },
        { text: '验证发布包', items: [
          { text: '桌面 App', link: '/examples/desktop-package' },
          { text: '独立 Server', link: '/examples/server-package' },
          { text: '历史资料兼容性', link: '/examples/compatibility' },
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
        miniSearch: {
          options: {
            tokenize(text) {
              const words = new Intl.Segmenter('zh-CN', { granularity: 'word' })
              return Array.from(words.segment(text.replace(/[./]/g, ' ')))
                .filter(word => word.isWordLike)
                .map(word => word.segment)
            },
          },
        },
        translations: {
          button: { buttonText: '搜索', buttonAriaLabel: '搜索文档' },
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
