# 模型与集合

模型相关的函数和公开类型由 `@rain-noyau/extension-contract` 提供。模型声明要保存的字段，集合提供读写这些记录的方法。完整接入步骤见[保存与读取资料](../guide/save-data.md)。

## defineModel() {#define-model}

```ts
type Scalar = string | number | boolean
type ModelField = Scalar | readonly string[] | JsonField
type ModelFields = Readonly<Record<string, ModelField | NullableField<ModelField>>>

interface Model<F extends ModelFields = ModelFields> {
  readonly name: string
  readonly defaults: F
  readonly unique?: readonly (readonly string[])[]
}

type KeyField<F extends ModelFields> = {
  [K in keyof F]: F[K] extends string | number | boolean ? K : never
}[keyof F] & string

function defineModel<F extends ModelFields>(
  name: string,
  defaults: F,
  options?: { unique?: readonly (readonly KeyField<F>[])[] },
): Model<F>
```

| 参数 | 说明 |
| --- | --- |
| `name` | 模块内的模型名称，以字母开头，后续可用字母、数字和下划线。同一模块内的名称不能重复，比较时忽略大小写。 |
| `defaults` | 字段名称及默认值。可传字符串、有限数值、布尔值、字符串数组或用 [json()](#json) 和 [nullable()](#nullable) 声明字段。字段名称遵循与模型名称相同的命名规则。 |
| `options.unique` | 可选。每个内层数组声明一组业务唯一键。组合中所有字段的值都相同时发生冲突。省略或传入 `[]` 时不约束业务字段。 |

返回模型声明。将它加入模块的 `models` 后，操作才能通过 `use(model)` 访问其记录。名称和字段在产品启动、注册模型时检查。

```js
const { defineModel } = require('@rain-noyau/extension-contract')

const Note = defineModel('note', { title: '', archived: false, tags: [] })
```

同名模型可以分别注册到不同模块，各模块的记录和唯一约束相互独立。

```js
const Season = defineModel('season', { work: '', season: 0, slug: '' }, {
  unique: [['work', 'season'], ['slug']],
})
```

这里的 `work` 与 `season` 共同标识一季，`slug` 单独唯一。每组至少包含一个字段，只能使用模型中已声明的不可空字符串、有限数值或布尔字段。字符串键不能包含空字符（U+0000）或孤立的 UTF-16 代理项。写入和匹配时遇到这类值会抛出 `InvalidDraft`，合法的表情符号可以使用。组内不能重复使用同一字段，交换顺序也不能重复声明同一组字段。声明无效或已有记录冲突时产品启动失败。参阅[用业务唯一键防止重复登记](../guide/save-data.md#unique-keys)。

## json(value) {#json}

```ts
type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type JsonField = { readonly kind: 'json'; readonly value: NonNullable<Json> }
function json(value: NonNullable<Json>): JsonField
```

传入非空的 JSON 默认值，返回供 [defineModel()](#define-model) 使用的字段声明。字段可保存字符串、布尔值、有限数值、数组和普通对象，嵌套成员可以为 `null`。要让整个字段可空，请使用 `nullable(json(value))`。

```js
const { defineModel, json, nullable } = require('@rain-noyau/extension-contract')
const Season = defineModel('season', {
  details: json({ titles: [] }), episodes: nullable(1), tags: [],
})
```

`details` 每次写入都替换整个值，不合并原对象的属性。不能按 JSON 内部路径查询、排序或局部修改。即使默认值是字符串数组，`json([])` 也只按 JSON 整值保存。需要按成员匹配时，像 `tags` 一样直接声明字符串数组。

注册模型时校验默认值，集合写入时校验新值。遇到 `undefined`、非有限数值、函数、稀疏数组、循环引用或 `Date` 等非 JSON 值时，抛出 `InvalidDraft`。

## nullable(value) {#nullable}

```ts
type NullableField<T extends ModelField> = { readonly kind: 'nullable'; readonly value: T }
function nullable<T extends ModelField>(value: T): NullableField<T>
```

传入字符串、有限数值、布尔值、字符串数组或 `json()` 的返回值，返回允许显式保存 `null` 的字段声明。新建时省略字段会采用传入的默认值，更新时省略字段会保留原值。未声明可空的字段收到 `null` 时抛出 `InvalidDraft`。

```js
const seasons = use(Season)
seasons.create({}).episodes                  // 1
seasons.create({ episodes: null }).episodes  // null
seasons.create({ episodes: 0 }).episodes     // 0
```

可空字段和 JSON 字段都不能用作业务唯一键。参阅[区分未知集数和零集](../guide/save-data.md#series)。

## use(model) {#use-model}

`use` 由框架传给[模块操作](./product-entry.md#operation)或后台事务回调。

```ts
interface UseModel {
  <F extends ModelFields>(model: Model<F>): Collection<F>
  registerPush?(input: Json): Json
}
```

传入当前模块注册的模型，返回对应的集合。集合只能在当前操作或事务内使用，结束后失效。

启用可靠推送后，事务中的 `use` 还支持登记待发消息。业务模块使用推送规范包提供的 [registerPush(use, input)](../extensions/push/api.md#register-push) 获取带类型的返回记录。

以下集合方法中的 `F` 表示模型的默认字段，`Properties<F>` 表示对应的可写字段类型，`Saved<F>` 则在字段上增加只读的 `$ref`。

::: details 字段与记录的完整类型
`FieldValue` 和 `Properties` 是下面展开签名时使用的辅助类型，无需从包中导入。

```ts
type FieldValue<T> = T extends NullableField<infer V> ? FieldValue<V> | null :
  T extends JsonField ? NonNullable<Json> :
  T extends readonly string[] ? string[] :
  T extends string ? string : T extends number ? number : boolean

type Properties<F extends ModelFields> = { -readonly [K in keyof F]: FieldValue<F[K]> }
type ObjectRef = { readonly $ref: string }
type Saved<F extends ModelFields> = ObjectRef & Properties<F>
```

:::

## collection.create(fields) {#create}

```ts
create(fields: Partial<Properties<F>>): Saved<F>
```

`fields` 是要保存的字段对象，所有业务唯一键字段必须显式提供，其他字段省略时使用模型默认值。返回新记录及框架分配的 `$ref`。缺少键字段、与已有键冲突、字段类型不符或包含未声明的字段时抛出 `InvalidDraft`。

```js
const saved = use(Note).create({ title: '第一条笔记', tags: ['工作'] })
// saved 包含 $ref、title、archived: false 和 tags: ['工作']
```

`$ref` 用于之后定位同一条记录。自行声明的 `id` 字段是普通业务字段，仍按你声明的类型读写。

## collection.upsert(key, fields) {#upsert}

```ts
upsert(key: readonly KeyField<F>[], fields: Partial<Properties<F>>):
  { status: 'created' | 'updated'; record: Saved<F> }
```

| 参数 | 说明 |
| --- | --- |
| `key` | 选择 [`unique`](#define-model) 中已声明的一整组字段。字段顺序不限，单字段键也使用数组，例如 `['slug']`。 |
| `fields` | 写入的字段对象。必须显式提供 `key` 中每个字段的值。只有全部相等才匹配。 |

匹配时更新传入的字段，保留原 `$ref` 和省略的字段，返回 `{ status: 'updated', record }`。未匹配时按 [`create()`](#create) 的规则新建，所有业务唯一键字段都要显式提供，返回 `{ status: 'created', record }`。`record` 是写入后的完整记录。

```js
const progress = use(Season).upsert(['work', 'season'], {
  work: 'A', season: 1, slug: 'a1',
})
```

## collection.insertIgnore(key, fields) {#insert-ignore}

```ts
insertIgnore(key: readonly KeyField<F>[], fields: Partial<Properties<F>>):
  { status: 'created' | 'skipped'; record: Saved<F> }
```

`key` 和 `fields` 的要求及新建结果与 [`upsert()`](#upsert) 相同。匹配时返回 `{ status: 'skipped', record }`，其中 `record` 是未修改的原记录。跳过本身不会通知订阅者。

```js
const result = use(Season).insertIgnore(['slug'], {
  work: 'A', season: 1, slug: 'a1',
})
```

两种方法都会校验字段，并且只按选定的键匹配。选择未声明的键、缺少必要字段、字段类型不符或与其他记录的业务唯一键冲突时抛出 `InvalidDraft`。例如按作品和季匹配到第一季，却指定了第二季已占用的 `slug`，即使调用 `insertIgnore()` 也会报错。完整示例见[按键保存进度](../guide/save-data.md#save-progress)。

## collection.batch(items) {#batch}

```ts
type BatchWrite<F extends ModelFields> =
  | { operation: 'create'; fields: Partial<Properties<F>> }
  | { operation: 'upsert' | 'insertIgnore'; key: readonly KeyField<F>[]; fields: Partial<Properties<F>> }

batch(items: readonly BatchWrite<F>[]): { status: 'created' | 'updated' | 'skipped'; record: Saved<F> }[]
```

`items` 是同一个集合的写入列表。每项的 `operation` 选择写入方法，`fields` 和 `key` 遵循对应方法的规则。

| `operation` | `key` | 可能返回的 `status` |
| --- | --- | --- |
| [`create`](#create) | 无需传入 | `created` |
| [`upsert`](#upsert) | 一组业务唯一键 | `created` 或 `updated` |
| [`insertIgnore`](#insert-ignore) | 一组业务唯一键 | `created` 或 `skipped` |

返回数组与输入一一对应。后项能读到前项的写入，每项的 `record` 保留该步结束时的完整记录。传入空数组返回 `[]`。空批次和全部跳过的批次不会触发变更通知。

```js
const results = use(Season).batch([
  { operation: 'create', fields: { work: 'D', season: 1, slug: 'd1' } },
  { operation: 'upsert', key: ['slug'], fields: { slug: 'd1', season: 2 } },
])
```

在空集合中，两项的 `record.$ref` 相同，`record.season` 分别是 `1`、`2`。完整示例见[一次保存多条进度](../guide/save-data.md#batch)。

批次与所在的[模块操作](./product-entry.md#operation)共用事务，提交后订阅者才能读到完整结果。输入不是数组、操作无效、字段校验失败或违反唯一约束时抛出 `InvalidDraft`。任一项出错，即使业务代码捕获错误，整个事务仍会撤销。只有操作成功返回，页面和后台任务才能确认本次保存已生效。

## collection.get(where, options?) {#get}

```ts
type RangeFilter<T> = { gt?: T; gte?: T; lt?: T; lte?: T }
type FieldFilter<T> = T extends NullableField<infer V> ? FieldFilter<V> | null :
  T extends JsonField ? never :
  T extends readonly string[] ? readonly string[] | { contains: string } :
  T extends string ? string | RangeFilter<string> | { contains: string; ignoreCase?: boolean } :
  T extends number ? number | RangeFilter<number> : boolean

type Where<F extends ModelFields> = {
  [K in keyof F]?: FieldFilter<F[K]>
} & Partial<ObjectRef>

interface GetOptions<F extends ModelFields> {
  orderBy?: Partial<Record<keyof F, 'asc' | 'desc'>>
  limit?: number
  offset?: number
}

get(where: Where<F>, options?: GetOptions<F>): Saved<F>[]
```

返回符合条件的记录数组，没有匹配记录时返回 `[]`。

| 参数 | 说明 |
| --- | --- |
| `where` | 必传的筛选对象。`{}` 匹配全部记录。多个字段须同时满足条件。 |
| `options.orderBy` | 按字符串、数值或布尔字段升序（`asc`）或降序（`desc`）排列。默认按内部记录标识排序。需要业务顺序时应显式指定。 |
| `options.limit` | 最多返回的记录数，须为非负安全整数。省略时不限制。 |
| `options.offset` | 跳过的记录数，须为非负安全整数，默认为 `0`。 |

`get()`、[`count()`](#count)、[`update()`](#update) 和 [`remove()`](#remove) 使用相同的筛选规则。上面的 `RangeFilter` 和 `FieldFilter` 用于展开签名，调用时只需传入 `where` 对象。

| 字段 | 条件示例 | 匹配规则 |
| --- | --- | --- |
| 字符串、数值、布尔值 | `{ archived: false }` | 与指定值相等。 |
| 可空字段 | `{ episodes: null }` | 只匹配空值。范围、片段和数组成员条件均不匹配空值。可空 JSON 仅支持这一种条件。 |
| 字符串、数值 | `{ time: { gte: 10, lt: 20 } }` | 大于等于 10 且小于 20。字符串按字典序比较，不解析日期。 |
| 字符串 | `{ title: { contains: '长安' } }` | 包含指定的连续片段。默认区分大小写，设置 `ignoreCase: true` 时先将两边转成小写。百分号和下划线等字符按字面匹配。 |
| 字符串数组 | `{ tags: { contains: '工作' } }` | 至少一个成员等于「工作」。仅有「工作日」时不匹配。 |
| 字符串数组 | `{ tags: ['工作', '工作'] }` | 整个数组相等，包括成员顺序和重复次数。 |

范围条件至少指定一侧边界。下界用 `gt`（大于）或 `gte`（大于等于），上界用 `lt`（小于）或 `lte`（小于等于）。边界值与字段类型须一致。同一侧同时指定两个边界，或把范围与片段条件写在同一个字段上，都会抛出 `InvalidDraft`。

```js
const notes = use(Note)
const all = notes.get({})
const page = notes.get(
  { archived: false, tags: { contains: '工作' } },
  { orderBy: { title: 'asc' }, limit: 10, offset: 0 },
)
```

查询返回的是记录值。直接修改返回对象的属性不会保存，保存修改请使用 `update()`。

## collection.count(where) {#count}

```ts
count(where: Where<F>): number
```

`where` 必传，规则见 [`get()`](#get)。返回符合条件的记录总数，没有匹配时返回 `0`。传 `{}` 可统计整个集合。`count()` 不接受分页参数。

```js
const notes = use(Note)
const where = { title: { contains: 'Vue', ignoreCase: true } }
const total = notes.count(where)
const rows = notes.get(where, { orderBy: { title: 'asc' }, offset: 10, limit: 10 })
```

在同一个操作中查询总数和本页内容，可以让它们对应同一份资料。完整示例见[筛选与分页](../guide/filter-data.md)。

## collection.update(where, changes) {#update}

```ts
update(where: Where<F>, changes: Partial<Properties<F>>): number
```

`where` 与 `get()` 使用相同的筛选规则。`changes` 只包含要修改的字段，未传字段保留原值。字符串数组和 JSON 值会整体替换。返回匹配的记录数，没有匹配记录时返回 `0`。

可以修改业务唯一键，记录的 `$ref` 保持不变。若修改后的键与另一条记录冲突，抛出 `InvalidDraft`，本次更新命中的所有记录都保留原值。

```js
const changed = use(Note).update({ archived: false }, { tags: ['待整理'] })
```

## collection.remove(where) {#remove}

```ts
remove(where: Where<F>): number
```

删除符合条件的记录，返回删除数，没有匹配记录时返回 `0`。`where` 与 `get()` 使用相同的筛选规则。传 `{}` 会删除这个模型的全部记录。

```js
const removed = use(Note).remove({ archived: true })
```

## objectRef(value) {#object-ref}

```ts
function objectRef(value: unknown): ObjectRef
```

接收已创建或查询到的记录，返回只含 `$ref` 的条件对象，用于定位同一条记录。缺少有效 `$ref` 时抛出 `InvalidDraft`。

```js
const { objectRef } = require('@rain-noyau/extension-contract')

const notes = use(Note)
const saved = notes.create({ title: '初稿' })
notes.update(objectRef(saved), { title: '定稿' })
```

## InvalidDraft {#invalid-draft}

```ts
class InvalidDraft extends Error {}
```

在操作中抛出这个错误，可以拒绝无效输入。在普通 `operations` 操作中，本次模型修改全部回滚，HTTP 响应为 400，响应正文是错误消息。前端客户端会抛出对应的 `OperationError`。

集合的类型校验也会抛出 `InvalidDraft`。业务层仍应检查自己的约束，例如标题不能为空。

```js
const { InvalidDraft } = require('@rain-noyau/extension-contract')

function create(input, use) {
  if (typeof input?.title !== 'string' || !input.title.trim()) {
    throw new InvalidDraft('请输入标题')
  }
  return use(Note).create({ title: input.title })
}
```
