# 模型与数据读写

新增、查询、修改和删除数据都通过集合完成。用 [defineModel(name, defaults, options?)](../api/models.md#define-model) 声明模型，将它放进业务模块的 `models`。在操作中通过 [use(model)](../api/models.md#use-model) 取得集合。集合只在当前事务中有效。

## 字段和默认值

| 要保存的值 | 声明方式 | 写入规则 |
| --- | --- | --- |
| 字符串、有限数值、布尔值 | 直接提供对应类型的默认值 | 按声明的类型校验 |
| 字符串列表 | 提供字符串数组 | 可按成员查询，更新时整体替换 |
| 对象或嵌套数组 | [json(value)](../api/models.md#json) | 整值保存，不能按内部路径查询或局部更新 |
| 可为空的字段 | [nullable(value)](../api/models.md#nullable) | 允许显式写入 `null` |

新建时省略的普通字段使用默认值。更新时省略的字段保持原值。[业务唯一键](./unique-keys.md)字段在新建时必须显式提供。

## 保存和读取数据 {#从页面保存和读取}

| 方法 | 用途 | 返回值 |
| --- | --- | --- |
| [create(fields)](../api/models.md#create) | 新建记录 | 含 `$ref` 的完整记录 |
| [get(where, options?)](../api/models.md#get) | [筛选、排序与分页](./filter-data.md) | 记录数组，无匹配返回 `[]` |
| [count(where)](../api/models.md#count) | 统计符合条件的记录 | 匹配数 |
| [update(where, changes)](../api/models.md#update) | 更新全部匹配记录 | 匹配数 |
| [remove(where)](../api/models.md#remove) | 删除全部匹配记录 | 删除数 |
| [upsert(key, fields)](../api/models.md#upsert) | 按唯一键新建或更新 | 状态和记录 |
| [insertIgnore(key, fields)](../api/models.md#insert-ignore) | 已存在时跳过 | 状态和记录 |
| [batch(items)](../api/models.md#batch) | [批量写入](./unique-keys.md#batch) | 按输入顺序排列的结果数组 |

## 只修改或删除一条记录 {#clear}

把 [objectRef(record)](../api/models.md#object-ref) 作为 `where`，按框架分配的 `$ref` 定位。自定义 `id` 仍是普通字段。直接修改查询返回的对象不会写回资料目录。

**空条件 `{}` 匹配整个集合。** 对 `remove` 使用空条件会清空这个模型。普通操作内的修改一起提交，抛出异常会撤销本次修改。

[示例 · 保存、读回和清空笔记](../examples/save-data.md)
