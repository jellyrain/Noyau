import { randomUUID } from 'node:crypto';
import { type DatabaseSync, type SQLInputValue, type SQLOutputValue } from 'node:sqlite';
import { InvalidDraft, type Json, type Model, type ObjectRef } from '@rain-noyau/extension-contract';

type Row = Record<string, SQLOutputValue>;
type Item = ObjectRef & Record<string, Json>;
type Options = { orderBy?: object; limit?: number; offset?: number };
type Scalar = string | number | boolean;

function plainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function scalarValue(name: string, value: unknown, sample: Scalar) {
  if (typeof value !== typeof sample) throw new InvalidDraft('字段类型不符：' + name);
  if (typeof value === 'boolean') return Number(value);
  if (typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))) return value;
  throw new InvalidDraft('数值须为有限数：' + name);
}

function jsonValue(name: string, value: unknown): string {
  if (value === null) throw new InvalidDraft('JSON 字段不可为空：' + name);
  try {
    return JSON.stringify(value, function (key, item: unknown) {
      // stringify 会先调用 toJSON，不能把转换后的字符串当作原始值。
      if (this[key] !== item) throw new TypeError();
      if (item === null || typeof item === 'string' || typeof item === 'boolean' || Number.isFinite(item)) return item;
      if (Array.isArray(item) && Reflect.ownKeys(item).length === item.length + 1) return item;
      if (plainObject(item) && Reflect.ownKeys(item).length === Object.keys(item).length) return item;
      throw new TypeError();
    });
  } catch {
    throw new InvalidDraft('无效的 JSON 值：' + name);
  }
}

function strings(name: string, value: unknown): string[] {
  if (!Array.isArray(value) || !value.every(item => typeof item === 'string')) {
    throw new InvalidDraft('字段须为文本列表：' + name);
  }
  return value;
}

const comparisons = new Map([['gt', '>'], ['gte', '>='], ['lt', '<'], ['lte', '<=']]);

function column(field: string) {
  return field.toLowerCase() === 'id' ? 'field:' + field : field;
}

function paging(value: number) {
  if (!Number.isSafeInteger(value) || value < 0) throw new InvalidDraft('分页参数须为非负整数');
  return value;
}

export function createCollection(db: DatabaseSync, module: string, model: Model, mode: 'runtime' | 'migration' = 'runtime') {
  const prefix = `${module}:${model.name}`;
  const main = `"${prefix}"`;
  const scalars = new Map<string, Scalar>();
  const json = new Map<string, string>();
  const nullable = new Set<string>();
  const lists = new Map<string, { defaults: string[]; values: string; links: string }>();
  const columns = ['id TEXT PRIMARY KEY NOT NULL'];
  const names = new Set<string>();
  for (const [field, declaration] of Object.entries(model.defaults)) {
    if (!/^[a-z][a-z0-9_]*$/i.test(field) || names.has(field.toLowerCase())) {
      throw new Error('无效或重复的模型字段：' + field);
    }
    names.add(field.toLowerCase());
    const allowsNull = plainObject(declaration) && declaration.kind === 'nullable';
    const sample = allowsNull ? declaration.value : declaration;
    if (allowsNull) nullable.add(field);
    if (typeof sample === 'string' || typeof sample === 'number' || typeof sample === 'boolean') {
      scalarValue(field, sample, sample);
      scalars.set(field, sample);
      const type = typeof sample === 'string' ? 'TEXT' : typeof sample === 'number' ? 'REAL' : 'INTEGER';
      columns.push(`"${column(field)}" ${type}${allowsNull ? '' : ' NOT NULL'}`);
    } else if (plainObject(sample) && sample.kind === 'json') {
      json.set(field, jsonValue(field, sample.value));
      columns.push(`"${column(field)}" TEXT${allowsNull ? '' : ' NOT NULL'}`);
    } else {
      // 空列表和 null 都没有成员，仅可空列表需要额外保存长度。
      if (allowsNull) columns.push(`"${column(field)}" INTEGER`);
      lists.set(field, { defaults: [...strings(field, sample)], values: `"${prefix}:${field}:values"`, links: `"${prefix}:${field}:links"` });
    }
  }
  db.exec(`CREATE TABLE IF NOT EXISTS ${main} (${columns.join(', ')})`);
  function withUniqueKeys<T>(write: () => T) {
    try {
      return write();
    } catch (error) {
      if (error instanceof Error && 'errcode' in error && error.errcode === 2067) {
        throw new InvalidDraft('业务唯一键冲突：' + prefix);
      }
      throw error;
    }
  }
  const keyFields = new Set<string>();
  const { unique = [] } = model;
  if (!Array.isArray(unique)) throw new Error('业务唯一键须为字段组合列表');
  const indexPrefix = prefix.toLowerCase() + ':unique-key:';
  const keys = new Map<string, readonly string[]>();
  for (const key of unique) {
    if (!Array.isArray(key) || !key.length || new Set(key).size !== key.length) {
      throw new Error('每组业务唯一键须包含至少一个字段，且字段不能重复');
    }
    for (const field of key) {
      if (!scalars.has(field) || nullable.has(field)) throw new Error('业务唯一键须使用不可空的标量字段：' + String(field));
      keyFields.add(field);
    }
    const signature = [...key].sort().join(':');
    const name = indexPrefix + signature.toLowerCase();
    if (keys.has(name)) throw new Error('重复的业务唯一键：' + signature);
    keys.set(name, [...key]);
  }
  if (mode === 'runtime') {
    for (const [name, key] of keys) {
      const fields = key.map(field => `"${column(field)}"`).join(', ');
      withUniqueKeys(() => db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS "${name}" ON ${main} (${fields})`));
    }
    for (const { name } of db.prepare('SELECT name FROM pragma_index_list(?)').all(prefix)) {
      if (typeof name === 'string' && name.startsWith(indexPrefix) && !keys.has(name)) {
        db.exec(`DROP INDEX "${name.replaceAll('"', '""')}"`);
      }
    }
  }
  for (const [field, { values, links }] of lists) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS ${values} (id INTEGER PRIMARY KEY, value TEXT NOT NULL UNIQUE);
      CREATE TABLE IF NOT EXISTS ${links} (
        owner TEXT NOT NULL REFERENCES ${main}(id) ON DELETE CASCADE, position INTEGER NOT NULL,
        member INTEGER NOT NULL REFERENCES ${values}(id), PRIMARY KEY (owner, position)
      );
      CREATE INDEX IF NOT EXISTS "${prefix}:${field}:reverse" ON ${links} (member, owner);
      CREATE TRIGGER IF NOT EXISTS "${prefix}:${field}:prune" AFTER DELETE ON ${links} BEGIN
        DELETE FROM ${values} WHERE id = OLD.member AND NOT EXISTS (SELECT 1 FROM ${links} WHERE member = OLD.member);
      END;
    `);
  }

  function hydrate(rows: Row[]) {
    const items = new Map<string, Item>();
    for (const row of rows) {
      const key = row.id as string;
      const item: Item = { $ref: prefix + '/' + key };
      for (const [field, sample] of scalars) {
        const value = row[column(field)];
        item[field] = value === null ? null : typeof sample === 'boolean' ? Boolean(value) : value as string | number;
      }
      for (const field of json.keys()) {
        const value = row[column(field)];
        item[field] = value === null ? null : JSON.parse(value as string);
      }
      for (const field of lists.keys()) item[field] = nullable.has(field) && row[column(field)] === null ? null : [];
      items.set(key, item);
    }
    const ids = [...items.keys()];
    for (const [field, { links, values }] of lists) {
      for (let i = 0; i < ids.length; i += 500) {
        const batch = ids.slice(i, i + 500);
        const members = db.prepare(`SELECT l.owner, v.value FROM ${links} l JOIN ${values} v ON v.id = l.member
          WHERE l.owner IN (${batch.map(() => '?').join(', ')}) ORDER BY l.owner, l.position`).all(...batch);
        for (const row of members) (items.get(row.owner as string)![field] as string[]).push(row.value as string);
      }
    }
    return [...items.values()];
  }

  function read(id: string) {
    const row = db.prepare(`SELECT * FROM ${main} WHERE id = ?`).get(id);
    return row ? hydrate([row])[0] : undefined;
  }

  function boundValue(field: string, value: unknown, sample: Scalar) {
    if (keyFields.has(field) && typeof value === 'string' && /[\p{Surrogate}\u0000]/u.test(value)) {
      throw new InvalidDraft('业务唯一键包含无效字符：' + field);
    }
    return scalarValue(field, value, sample);
  }

  function parseFields(input: Record<string, unknown>, creating: boolean) {
    if (!plainObject(input)) throw new InvalidDraft('字段须为对象');
    for (const name of Object.keys(input)) {
      if (!scalars.has(name) && !json.has(name) && !lists.has(name)) throw new InvalidDraft('未声明的模型字段：' + name);
    }
    if (creating) {
      for (const field of keyFields) {
        if (!Object.hasOwn(input, field)) throw new InvalidDraft('缺少业务唯一键字段：' + field);
      }
    }
    const fields = [...scalars.keys(), ...json.keys()].filter(field => creating || Object.hasOwn(input, field));
    const params = fields.map(field => {
      if (input[field] === null && nullable.has(field)) return null;
      if (json.has(field)) return Object.hasOwn(input, field) ? jsonValue(field, input[field]) : json.get(field)!;
      const sample = scalars.get(field)!;
      const value = Object.hasOwn(input, field) ? input[field] : sample;
      return boundValue(field, value, sample);
    });
    const changedLists = new Map<string, string[]>();
    for (const [field, { defaults }] of lists) {
      const provided = Object.hasOwn(input, field);
      if (!provided && !creating) continue;
      const value = provided ? input[field] : defaults;
      const members = value === null && nullable.has(field) ? null : strings(field, value);
      if (nullable.has(field)) {
        fields.push(field);
        params.push(members?.length ?? null);
      }
      if (provided || defaults.length) changedLists.set(field, members ?? []);
    }
    return { fields, params, changedLists };
  }

  function writeLists(ids: string[], changedLists: Map<string, string[]>) {
    for (const [field, members] of changedLists) {
      const { links, values } = lists.get(field)!;
      const clear = db.prepare(`DELETE FROM ${links} WHERE owner = ?`);
      const insertValue = db.prepare(`INSERT INTO ${values}(value) VALUES (?) ON CONFLICT(value) DO NOTHING`);
      const link = db.prepare(`INSERT INTO ${links}(owner, position, member) SELECT ?, ?, id FROM ${values} WHERE value = ?`);
      for (const id of ids) {
        clear.run(id);
        for (const [position, value] of members.entries()) {
          insertValue.run(value);
          link.run(id, position, value);
        }
      }
    }
  }

  function filter(where: object) {
    if (!plainObject(where)) throw new InvalidDraft('where 须为条件对象');
    if (Reflect.ownKeys(where).length !== Object.keys(where).length) throw new InvalidDraft('条件字段须为可枚举的字符串');
    const conditions: string[] = [];
    const params: SQLInputValue[] = [];
    const index = new Map<string, string>();
    for (const [field, match] of Object.entries(where)) {
      if (field === '$ref') {
        const scope = prefix + '/';
        if (typeof match !== 'string' || !match.startsWith(scope) || match.length === scope.length) {
          throw new InvalidDraft('对象引用不属于当前模型');
        }
        conditions.push('id = ?');
        params.push(match.slice(scope.length));
        continue;
      }
      if (match === null && nullable.has(field)) {
        conditions.push(`"${column(field)}" IS NULL`);
        continue;
      }
      const list = lists.get(field);
      if (list) {
        if (Array.isArray(match)) {
          const values = strings(field, match);
          const length = nullable.has(field) ? `"${column(field)}"` : `(SELECT count(*) FROM ${list.links} WHERE owner = ${main}.id)`;
          conditions.push(`${length} = ?
            AND NOT EXISTS (
              SELECT l.position, v.value FROM ${list.links} l JOIN ${list.values} v ON v.id = l.member
              WHERE l.owner = ${main}.id EXCEPT SELECT key, value FROM json_each(?)
            )`);
          params.push(values.length, JSON.stringify(values));
          continue;
        }
        if (!plainObject(match) || Object.keys(match).length !== 1 || !Object.hasOwn(match, 'contains') || typeof match.contains !== 'string') {
          throw new InvalidDraft('文本列表条件须为列表或 contains 对象：' + field);
        }
        conditions.push(`id IN (SELECT l.owner FROM ${list.links} l JOIN ${list.values} v ON v.id = l.member WHERE v.value = ?)`);
        params.push(match.contains);
      } else {
        const sample = scalars.get(field);
        if (sample === undefined) throw new InvalidDraft('无效的筛选字段：' + field);
        if (plainObject(match)) {
          if (typeof sample === 'string' && Object.hasOwn(match, 'contains')) {
            if (typeof match.contains !== 'string' || ('ignoreCase' in match && typeof match.ignoreCase !== 'boolean') ||
                Reflect.ownKeys(match).some(key => key !== 'contains' && key !== 'ignoreCase')) {
              throw new InvalidDraft('无效的文本片段条件：' + field);
            }
            boundValue(field, match.contains, sample);
            const text = `"${column(field)}"`;
            conditions.push(`instr(${match.ignoreCase ? `noyau_lower(${text})` : text}, ?) > 0`);
            params.push(match.ignoreCase ? match.contains.toLowerCase() : match.contains);
            continue;
          }
          const bounds = Object.entries(match);
          if (typeof sample === 'boolean' || !bounds.length || bounds.length !== Reflect.ownKeys(match).length ||
              ('gt' in match && 'gte' in match) || ('lt' in match && 'lte' in match)) {
            throw new InvalidDraft('无效的范围条件：' + field);
          }
          for (const [key, value] of bounds) {
            const comparison = comparisons.get(key);
            if (!comparison) throw new InvalidDraft('无效的范围条件：' + field);
            conditions.push(`"${column(field)}" ${comparison} ?`);
            params.push(boundValue(field, value, sample));
          }
        } else {
          conditions.push(`"${column(field)}" = ?`);
          params.push(boundValue(field, match, sample));
        }
        index.set(column(field), 'asc');
      }
    }
    return { sql: conditions.length ? ' WHERE ' + conditions.join(' AND ') : '', params, index };
  }

  function countMatching(sql: string, params: SQLInputValue[]) {
    return Number(db.prepare(`SELECT count(*) AS n FROM ${main}${sql}`).get(...params)!.n);
  }

  function get(where: object, { orderBy = {}, limit, offset = 0 }: Options = {}) {
    const { sql, params, index } = filter(where);
    const order = new Map<string, string>();
    for (const [field, direction] of Object.entries(orderBy)) {
      if (!scalars.has(field) || (direction !== 'asc' && direction !== 'desc')) {
        throw new InvalidDraft('无效的排序：' + field);
      }
      order.set(column(field), direction);
    }
    if (!order.has('id')) order.set('id', 'asc');
    const terms = (parts: Map<string, string>) => [...parts].map(([name, dir]) => `"${name}" ${dir}`).join(', ');
    for (const [name, dir] of order) index.set(name, dir);
    if (index.size > 1) {
      const key = [...index].map(([name, dir]) => name + ':' + dir).join(':');
      db.exec(`CREATE INDEX IF NOT EXISTS "${prefix}:query:${key}" ON ${main} (${terms(index)})`);
    }
    return hydrate(db.prepare(`SELECT * FROM ${main}${sql} ORDER BY ${terms(order)} LIMIT ? OFFSET ?`)
      .all(...params, limit === undefined ? -1 : paging(limit), paging(offset)));
  }

  function insert(id: string, input: Record<string, unknown>) {
    const { fields, params, changedLists } = parseFields(input, true);
    const columns = ['id', ...fields.map(column)].map(field => `"${field}"`);
    const insertRow = db.prepare(`INSERT INTO ${main} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`);
    withUniqueKeys(() => insertRow.run(id, ...params));
    writeLists([id], changedLists);
  }

  function declaredKey(key: readonly string[]) {
    const selected = Array.isArray(key) && [...keys.values()].find(fields =>
      fields.length === key.length && fields.every(field => key.includes(field)));
    if (!selected) throw new InvalidDraft('请指定已声明的业务唯一键');
    return selected;
  }

  function matchingId(key: readonly string[], input: Record<string, unknown>) {
    if (!plainObject(input)) throw new InvalidDraft('字段须为对象');
    const params = key.map(field => {
      if (!Object.hasOwn(input, field)) throw new InvalidDraft('缺少业务唯一键字段：' + field);
      return boundValue(field, input[field], scalars.get(field)!);
    });
    const where = key.map(field => `"${column(field)}" = ?`).join(' AND ');
    return db.prepare(`SELECT id FROM ${main} WHERE ${where}`).get(...params)?.id as string | undefined;
  }

  return {
    keyFields,
    upsert(key: readonly string[], input: Record<string, unknown>) {
      const id = matchingId(declaredKey(key), input);
      if (!id) return { status: 'created' as const, record: this.create(input) };
      this.update({ $ref: prefix + '/' + id }, input);
      return { status: 'updated' as const, record: read(id)! };
    },
    insertIgnore(key: readonly string[], input: Record<string, unknown>) {
      const selected = declaredKey(key);
      const id = matchingId(selected, input);
      if (!id) return { status: 'created' as const, record: this.create(input) };
      parseFields(input, false);
      const record = read(id)!;
      for (const other of keys.values()) {
        if (other === selected || !other.some(field => Object.hasOwn(input, field))) continue;
        const owner = matchingId(other, { ...record, ...input });
        if (owner && owner !== id) throw new InvalidDraft('业务唯一键冲突：' + prefix);
      }
      return { status: 'skipped' as const, record };
    },
    create(input: Record<string, unknown>) {
      const id = randomUUID();
      insert(id, input);
      return read(id)!;
    },
    restore(ref: string, fields: Record<string, unknown>) {
      const scope = prefix + '/';
      if (!ref.startsWith(scope) || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(ref.slice(scope.length))) {
        throw new InvalidDraft('无效的快照对象引用');
      }
      try {
        insert(ref.slice(scope.length), fields);
      } catch (error) {
        if (error instanceof Error && 'errcode' in error && error.errcode === 1555) throw new InvalidDraft('重复的快照对象引用');
        throw error;
      }
    },
    get,
    count(where: object) {
      const { sql, params } = filter(where);
      return countMatching(sql, params);
    },
    *scan() {
      const page = db.prepare(`SELECT * FROM ${main} WHERE id > ? ORDER BY id LIMIT 16`);
      let after = '';
      while (true) {
        const rows = page.all(after);
        if (!rows.length) return;
        yield* hydrate(rows);
        after = rows[rows.length - 1].id as string;
      }
    },
    update(where: object, changes: Record<string, unknown>) {
      const { sql, params } = filter(where);
      const { fields, params: values, changedLists } = parseFields(changes, false);
      const set = fields.map(field => `"${column(field)}" = ?`).join(', ');
      // 修改筛选字段或标签前，先固定本次更新命中的对象。
      const ids = changedLists.size
        ? db.prepare(`SELECT id FROM ${main}${sql}`).all(...params).map(row => row.id as string)
        : undefined;
      if (set) {
        const change = db.prepare(`UPDATE ${main} SET ${set}${sql}`);
        const result = withUniqueKeys(() => change.run(...values, ...params));
        if (!ids) return Number(result.changes);
      }
      if (!ids) return countMatching(sql, params);
      writeLists(ids, changedLists);
      return ids.length;
    },
    remove(where: object) {
      const { sql, params } = filter(where);
      return Number(db.prepare(`DELETE FROM ${main}${sql}`).run(...params).changes);
    },
  };
}

export type StoredModel = ReturnType<typeof createCollection>;
