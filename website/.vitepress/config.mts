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
      { text: '扩展包', activeMatch: '^/extensions/', items: [
        { text: '按用途选择扩展包', link: '/extensions/' },
        { text: 'Transfer · 导入与导出', link: '/extensions/transfer/' },
        { text: 'Tasks · 后台任务', link: '/extensions/tasks/' },
        { text: 'Theme · 主题选择', link: '/extensions/theme/' },
        { text: 'Push · 推送渠道', link: '/extensions/push/' },
      ] },
      { text: '示例', link: '/examples/notes', activeMatch: '^/examples/' },
    ],
    sidebar: {
      '/api/': [
        { text: '核心 API', items: [
          { text: '总览', link: '/api/framework' },
          { text: '产品声明', link: '/api/product-entry' },
          { text: '模型与集合', link: '/api/models' },
        ] },
        { text: '方法', items: [
          { text: '前端模块调用', link: '/api/client' },
          { text: 'system 模块操作', link: '/api/system-access' },
          { text: '启动桌面 App', link: '/api/desktop' },
          { text: '启动独立 Server', link: '/api/server' },
        ] },
        { text: 'HTTP 端点', items: [
          { text: '业务模块请求', link: '/api/http/modules' },
          { text: '局域网访问', link: '/api/http/server-access' },
        ] },
      ],
      '/extensions/': [
        { text: '扩展包', items: [{ text: '按用途选择', link: '/extensions/' }] },
        { text: '安装与接入', items: [
          { text: 'Transfer · 导入与导出', link: '/extensions/transfer/' },
          { text: 'Tasks · 后台任务', link: '/extensions/tasks/' },
          { text: 'Theme · 主题选择', link: '/extensions/theme/' },
          { text: 'Push · 推送渠道', link: '/extensions/push/' },
        ] },
      ],
      '/extensions/transfer/': [
        { text: '扩展包总览', link: '/extensions/' },
        { text: 'Transfer', items: [
          { text: '安装与接入', link: '/extensions/transfer/' },
          { text: '方法与模块操作', link: '/extensions/transfer/api' },
          { text: 'HTTP 端点', link: '/extensions/transfer/http' },
        ] },
      ],
      '/extensions/tasks/': [
        { text: '扩展包总览', link: '/extensions/' },
        { text: 'Tasks', items: [
          { text: '安装与接入', link: '/extensions/tasks/' },
          { text: '方法与模块操作', link: '/extensions/tasks/api' },
          { text: 'HTTP 端点', link: '/extensions/tasks/http' },
        ] },
      ],
      '/extensions/theme/': [
        { text: '扩展包总览', link: '/extensions/' },
        { text: 'Theme', items: [
          { text: '安装与接入', link: '/extensions/theme/' },
          { text: '方法与模块操作', link: '/extensions/theme/api' },
          { text: 'HTTP 端点', link: '/extensions/theme/http' },
        ] },
      ],
      '/extensions/push/': [
        { text: '扩展包总览', link: '/extensions/' },
        { text: 'Push', items: [
          { text: '安装与接入', link: '/extensions/push/' },
          { text: '渠道与调用方法', link: '/extensions/push/api' },
          { text: 'HTTP 端点', link: '/extensions/push/http' },
        ] },
      ],
      '/examples/': [
        {
          text: '官方示例',
          items: [{ text: '最小笔记', link: '/examples/notes' }],
        },
      ],
      '/guide/': [
        {
          text: '指南',
          items: [
            { text: '简介', link: '/guide/introduction' },
            { text: '快速上手', link: '/guide/quick-start' },
            { text: '接入产品', link: '/guide/product-entry' },
            { text: '保存与读取资料', link: '/guide/save-data' },
            { text: '配置局域网访问', link: '/guide/lan-access' },
          ],
        },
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
