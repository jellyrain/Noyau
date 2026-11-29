import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitepress'

export default defineConfig({
  lang: 'zh-CN',
  title: 'Noyau',
  description: '使用同一份产品入口开发桌面 App 和独立 Server。',
  base: '/Noyau/',
  vite: {
    publicDir: fileURLToPath(new URL('../../assets/', import.meta.url)),
  },
  themeConfig: {
    logo: '/noyau.png',
    nav: [
      { text: '指南', link: '/guide/introduction', activeMatch: '^/guide/' },
      { text: 'API 参考', link: '/api/framework', activeMatch: '^/api/' },
      { text: '官方示例', link: '/examples/notes', activeMatch: '^/examples/' },
    ],
    sidebar: {
      '/api/': [
        { text: 'API 参考', items: [{ text: '总览', link: '/api/framework' }] },
        { text: '产品开发', items: [
          { text: '产品声明', link: '/api/product-entry' },
          { text: '前端模块调用', link: '/api/client' },
          { text: '手动导出与导入', link: '/api/transfer' },
        ] },
        { text: '启动宿主', items: [
          { text: '桌面 App', link: '/api/desktop' },
          { text: '独立 Server', link: '/api/server' },
        ] },
        { text: '内置模块', items: [{ text: '局域网访问', link: '/api/system-access' }] },
      ],
      '/examples/': [
        {
          text: '官方示例',
          items: [{ text: '最小笔记', link: '/examples/notes' }],
        },
      ],
      '/': [
        {
          text: '开始',
          items: [
            { text: '简介', link: '/guide/introduction' },
            { text: '快速上手', link: '/guide/quick-start' },
          ],
        },
        {
          text: '指南',
          items: [{ text: '接入产品', link: '/guide/product-entry' }],
        },
        {
          text: 'API 参考',
          items: [{ text: '总览', link: '/api/framework' }],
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
