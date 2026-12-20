# 接入 Vue 或 React 项目

如果你已经有一个能构建出 `dist/index.html` 的前端项目，可以保留原有的组件和构建流程。下面给页面加一个「读取应用名称」按钮，让它从 Noyau 读取一行文字。

以下命令在**已有前端项目的根目录**执行。需要 Node.js 24.15.0 或更高版本。示例用 pnpm，假设项目的构建命令是 `pnpm build`。

## 安装运行端和客户端

```sh
pnpm add --save-exact @rain-noyau/server@0.8.0 @rain-noyau/extension-contract@0.8.0
```

`server` 负责提供页面和业务接口。前端从 `@rain-noyau/extension-contract/client` 导入 [`callOperation()`](../api/client.md#call-operation)，通过模块标识和操作名发起请求。

## 指定页面目录和业务模块

在 `package.json` 旁新建 `product.cjs`。如果你的构建工具输出到其他目录，请把 `dist` 换成实际目录名。

```js [product.cjs]
const { join } = require('node:path')

const app = {
  id: 'app',
  operations: {
    info() {
      return { name: '我的第一个应用' }
    },
  },
}

module.exports = {
  page: join(__dirname, 'dist'),
  modules: [app],
}
```

在同一目录新建 `server.cjs`。业务资料保存在 `data` 中，重新构建 `dist` 时会保留这份资料。

<<< ../starter/hello-noyau/server.cjs{js} [server.cjs]

## 在组件中读取应用名称

选择你使用的框架。可以先把下面的组件临时用作根组件，或在现有页面里引入它。

::: code-group

```vue [Vue · App.vue]
<script setup>
import { ref } from 'vue'
import { callOperation } from '@rain-noyau/extension-contract/client'

const name = ref('')
async function loadName() {
  const { data } = await callOperation('app', 'info')
  name.value = data.name
}
</script>

<template>
  <button @click="loadName">读取应用名称</button>
  <p>{{ name }}</p>
</template>
```

```jsx [React · App.jsx]
import { useState } from 'react'
import { callOperation } from '@rain-noyau/extension-contract/client'

export default function App() {
  const [name, setName] = useState('')

  async function loadName() {
    const { data } = await callOperation('app', 'info')
    setName(data.name)
  }

  return (
    <>
      <button onClick={loadName}>读取应用名称</button>
      <p>{name}</p>
    </>
  )
}
```

:::

## 构建并打开页面

```sh
pnpm build
node server.cjs
```

打开终端打印的本机地址，点击「读取应用名称」。按钮下方应出现「我的第一个应用」。把 `info()` 返回的文字改成你的产品名，重启 Server 后再点一次，看看结果有什么变化。

::: tip 按钮没有反应？
先确认你打开的是 Noyau 打印的地址。页面用相对路径请求 `/api/modules/app/info`，直接打开 HTML 文件或只启动前端开发服务器时，这个地址没有对应的业务模块。修改组件后，请重新构建前端并刷新页面。
:::

想在桌面使用同一个组件？按 `Ctrl+C` 停止 Server，在项目根目录新建 `desktop.cjs`，再按[在桌面接着写](./notepad.md#在桌面窗口打开)安装并启动桌面端。

<<< ../starter/hello-noyau/desktop.cjs{js} [desktop.cjs]

桌面窗口和浏览器中的按钮应显示同样的名称。接下来可以学习[如何保存和读取资料](./save-data.md)。
