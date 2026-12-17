# 唯一键与批量写入

如果多次请求可能写入同一条业务记录，用模型的 `unique` 声明唯一键，再按重复时的处理方式选择方法。

## 如何处理重复记录 {#save-progress}

| 方法 | 没有匹配 | 已有匹配 |
| --- | --- | --- |
| [create(fields)](../api/models.md#create) | 返回新记录 | 抛出 `InvalidDraft` |
| [upsert(key, fields)](../api/models.md#upsert) | `created` | `updated`，保留原 `$ref` 和未传字段 |
| [insertIgnore(key, fields)](../api/models.md#insert-ignore) | `created` | `skipped`，返回原记录，不触发变更通知 |

后两种方法返回 `{ status, record }`。`key` 必须是已声明的一整组字段名，`fields` 须包含这一组的全部值。可能新建记录时，须提供**所有**唯一键字段。

## 声明业务唯一键 {#unique-keys}

[defineModel](../api/models.md#define-model) 的 `options.unique` 是二维数组。每个内层数组是一组约束。同一组中所有值相同才算冲突，任一组冲突都会阻止写入。

- 每组至少一个字段，只能使用不可空的字符串、有限数值和布尔字段。
- 组内字段不能重复。调整顺序仍算同一组。
- 已有记录违反约束时启动失败。为旧资料添加唯一键前，先[迁移重复记录](./migration.md#unique-keys)。

## 批量写入 batch {#batch}

[collection.batch(items)](../api/models.md#batch) 按顺序执行同一集合的写入。每项提供 `operation` 和 `fields`，选择 `upsert` 或 `insertIgnore` 时还需 `key`。后项能读到前项的结果，返回值记录每一步完成时的状态和记录。

批次与外层操作共用事务。任一项失败，即使捕获错误，整个事务也会撤销。空批次返回 `[]`，空批次和全部跳过的批次都不会通知订阅者。

[示例 · 更新追剧进度并跳过重复提醒](../examples/unique-keys.md)
