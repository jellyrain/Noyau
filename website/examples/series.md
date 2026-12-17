# 记录多季剧集

用一个可以运行的追剧应用，看看如何保存「未知」和「零集」这两种不同的状态。这个示例使用 Noyau 仓库里的 `src/examples/series`。

## 区分未知集数和零集 {#series}

如果新建一季时默认已有一集，集数尚未公布时又要显示「未知」，可以把集数声明成 `nullable(1)`。用 `json()` 保存每季的剧集标题，保留普通字符串数组来按标签筛选。

```js
const { defineModel, json, nullable } = require('@rain-noyau/extension-contract')

const Season = defineModel('season', {
  season: 0, episodes: nullable(1), details: json({ titles: [] }), tags: [],
}, { unique: [['season']] })
```

## 在浏览器里登记三季

先按[准备示例](./notes.md#准备示例)安装依赖并构建仓库。在仓库根目录启动 Server，打开终端打印的本机地址，点击「登记三季」。

```sh
node src/examples/series/index.cjs
```

首次登记后，页面显示以下三行。重复点击不会覆盖已登记的资料。

| 季 | 创建时传入的字段 | 已发布 | 剧集标题 |
| --- | --- | --- | --- |
| 第 1 季 | 省略 `episodes` | 1 集 | 启程 |
| 第 2 季 | `episodes: null` | 未知 | — |
| 第 3 季 | `episodes: 0` | 0 集 | — |

## 在桌面发布新剧集

按 `Ctrl+C` 停服，等终端返回后启动桌面 App。两端都使用仓库下的 `dist/series`。

```sh
pnpm --filter @noyau-example/desktop exec electron ../series/index.cjs
```

核对三行内容，点击「发布第二季首集」。页面应显示第二季已有「1 集」，标题为「归途」。退出桌面 App，重新启动 Server 并刷新页面，确认能看到同样的结果。

示例的 `publish` 操作同时更新集数和整份 `details`。原先的 `pending` 属性随旧值一起被替换。若只想更改一个属性，请在同一次操作中先读取原值，组装完整对象再保存。

::: details 查看示例的产品入口
<<< ../../src/examples/series/product.cjs{js}
:::

页面用 `episodes === null` 判断是否显示「未知」，这样不会把 `0` 当成空值。查询未知集数时也可以直接写 `use(Season).get({ episodes: null })`。使用[导出标记](../extensions/transfer/index.md)备份时，选中的字段会保留显式空值，未选中的非键字段在导入时使用模型默认值。详见 [json()](../api/models.md#json) 和 [nullable()](../api/models.md#nullable)。

继续阅读[防止重复写入与批量保存](../guide/unique-keys.md)，了解如何为同一集只登记一次提醒。
