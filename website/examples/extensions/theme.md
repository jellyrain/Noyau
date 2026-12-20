# 在两端沿用同一个主题

为产品注册浅色、深色和「护眼」三个主题。用户在一个页面选中主题后，同一 Server 的其他页面会跟着切换。桌面 App 接管资料目录后也会读到这个选择。

## 注册主题

沿用记事页的 `server.cjs` 和 `desktop.cjs`。在产品根目录安装与宿主版本一致的主题包，再安装用于构建示例页面的 Vite。[记事页](../notepad.md)

```sh
pnpm add --save-exact @rain-noyau/theme@0.8.0
pnpm add -D vite
```

将 `product.cjs` 改为以下内容。下面的入口只注册主题，`light` 是新资料目录的默认项。即使显示名称变更，也请保留同一个主题标识。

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

新建 `theme-page/index.html` 和 `theme-page/main.js`。页面启动时订阅主题选择，把收到的标识设在根元素上。根元素的颜色和 CSS 变量也可供工具栏、编辑区和产品弹窗使用。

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

## 从另一个页面与桌面窗口核对

在产品根目录构建页面并启动 Server。构建结果会写入 `ui`，请使用示例项目的副本。

```sh
pnpm exec vite build theme-page --outDir ../ui
node server.cjs
```

1. 用两个浏览器窗口打开终端打印的地址。在第一个窗口点击「外观」并选择「护眼」。收到「主题选择已保存」后，检查两页的编辑区、工具栏和外观弹窗，都应使用护眼配色。再开一个窗口，应直接显示「护眼」。
2. 按 `Ctrl+C` 停止 Server，再运行 `pnpm exec electron desktop.cjs`。桌面窗口也应显示「护眼」。

::: details 继续验证断线、强制退出和主题移除
关闭桌面 App，重新运行 `node server.cjs`，在两个窗口打开产品页。

1. 让第二个窗口离线，在第一个窗口切换到深色。恢复连接后，第二个窗口应显示深色。
2. 在发起深色切换的窗口看到成功提示后，从系统进程管理器强制结束本次示例的 Server 进程。执行 `pnpm exec electron desktop.cjs` 接管同一个资料目录，核对编辑区、工具栏和外观弹窗都呈现深色。
3. 在桌面选中「护眼」，收到成功提示后强制结束本次示例的 Electron 主进程。再运行 `node server.cjs`，打开产品页，这三处应呈现护眼配色。
4. 停服，从产品入口和页面选项中移除 `eye-care`，把 `defaultTheme` 改成 `dark`。重新构建页面并启动 Server，同一个资料目录应显示深色。
:::

[主题方法与操作](../../extensions/theme/api.md) · [HTTP 端点](../../extensions/theme/http.md) · [在最小笔记里切换主题](../features.md#theme)
