# Theme：保存主题选择

为产品注册浅色、深色和「护眼」三个主题。用户在一个页面选中主题后，同一 Server 的其他页面会跟着切换。桌面 App 接管资料目录后也会读到这个选择。

Theme 保存和同步主题标识。每个主题的颜色、组件样式和选择界面由产品编写，下面会用一个完整页面演示接入。

## 注册主题

沿用快速上手的 `server.cjs` 和 `desktop.cjs`。在产品根目录安装与宿主版本一致的主题包，再安装用于构建示例页面的 Vite。[快速上手](../../guide/quick-start.md)

本例会替换 `product.cjs`，并把构建结果写入 `ui`。建议在快速上手项目的副本中操作。只使用 Server 时，可以跳过桌面验证。

```sh
pnpm add --save-exact @rain-noyau/theme@0.1.0
pnpm add -D vite
```

两个运行端加载同一个产品入口。下面的入口只注册主题，`light` 是新资料目录的默认项。即使显示名称变更，也请保留同一个主题标识。

```js [product.cjs]
const { join } = require('node:path')
const { createThemeModule } = require('@rain-noyau/theme')

module.exports = {
  page: join(__dirname, 'ui'),
  modules: [createThemeModule({
    themes: ['light', 'dark', 'eye-care'],
    defaultTheme: 'light',
  })],
}
```

## 用产品样式显示选择

新建 `theme-page/index.html`。页面启动时订阅主题选择，把收到的标识设在根元素上。根元素的颜色和 CSS 变量也可供工具栏、编辑区和产品弹窗使用。

`theme-page` 保存页面源码，`ui` 保存构建输出。下面的 `@rain-noyau/theme/client` 导入由 Vite 处理。

```html [theme-page/index.html]
<!doctype html>
<html lang="zh-CN">
  <meta charset="utf-8">
  <title>主题示例</title>
  <style>
    :root { --page: #f8f6f0; --surface: #fffefa; --ink: #242c28 }
    :root[data-theme="dark"] { color-scheme: dark; --page: #19201d; --surface: #252e29; --ink: #edf1e9 }
    :root[data-theme="eye-care"] { --page: #dce6ce; --surface: #ecf1dd; --ink: #273521 }
    body { background: var(--page); color: var(--ink) }
    nav, textarea, dialog, button, select { background: var(--surface); color: var(--ink) }
    nav, dialog { padding: 1rem }
  </style>
  <nav aria-label="工具栏"><button id="appearance">外观</button></nav>
  <label>编辑区 <textarea>在这里预览当前配色。</textarea></label>
  <dialog aria-label="外观">
    <label>主题
      <select disabled>
        <option value="light">浅色</option>
        <option value="dark">深色</option>
        <option value="eye-care">护眼</option>
      </select>
    </label>
    <p role="status"></p>
    <button id="close">关闭</button>
  </dialog>
  <script type="module" src="./main.js"></script>
</html>
```

```js [theme-page/main.js]
import { selectTheme, watchTheme } from '@rain-noyau/theme/client'

const menu = document.querySelector('select')
const status = document.querySelector('[role=status]')
const dialog = document.querySelector('dialog')
document.querySelector('#appearance').onclick = () => dialog.showModal()
document.querySelector('#close').onclick = () => dialog.close()
const controller = new AbortController()
let saving = false

async function display() {
  for await (const id of watchTheme(controller.signal)) {
    document.documentElement.dataset.theme = id
    menu.value = id
    menu.disabled = saving
  }
}
void display()

menu.onchange = async () => {
  saving = menu.disabled = true
  status.textContent = '正在保存主题…'
  try {
    const saved = await selectTheme(menu.value)
    status.textContent = '主题选择已保存（' + saved + '）'
  } catch (error) {
    menu.value = document.documentElement.dataset.theme
    status.textContent = error.rejected ? '主题选择被拒绝' : '主题选择保存结果待确认'
  } finally {
    saving = menu.disabled = false
  }
}
```

## 运行页面

在产品根目录构建页面并启动 Server。

```sh
pnpm exec vite build theme-page --outDir ../ui
node server.cjs
```

打开终端打印的地址，点击「外观」并选择「护眼」。收到「主题选择已保存」后，编辑区、工具栏和外观弹窗应使用护眼配色。

再用一个浏览器窗口打开同一地址，它会直接显示「护眼」。在任一窗口切换主题，另一个窗口也会更新，无需刷新页面。

如果安装了桌面 App，按 `Ctrl+C` 停止 Server，等终端返回后运行 `pnpm exec electron desktop.cjs`。桌面页面会沿用保存在同一资料目录中的主题选择。

## 处理连接中断和主题变更

`watchTheme()` 会在连接恢复后重新读取当前选择。保存时应等 `selectTheme()` 成功返回后再提示「已保存」。如果未收到成功回执，可以保留提示，等待订阅读回当前值。关于如何区分明确拒绝和结果待确认，参阅 [selectTheme()](./api.md#selecttheme)。

产品新版移除某个主题后，若资料目录仍保存着这个标识，模块会返回当前声明的 `defaultTheme`。你可以在停服后移除 `eye-care`，同时修改页面选项并重新构建，观察页面回到默认配色。

[主题方法与操作](./api.md) · [HTTP 端点](./http.md) · [在最小笔记里切换主题](../../examples/notes.md#theme)
