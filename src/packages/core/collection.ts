import { type DatabaseSync, type SQLInputValue, type SQLOutputValue } from 'node:sqlite';
import { InvalidDraft, type Json, type Model } from '@noyau/extension-contract';

type Row = Record<string, SQLOutputValue>;
type Item = { id: string } & Record<string, Json>;
type Options = { where?: object; orderBy?: object; limit?: number; offset?: number };
type Scalar = string | number | boolean;

function scalarValue(name: string, value: unknown, sample: Scalar) {
  if (typeof value !== typeof sample) throw new InvalidDraft('字段类型不符：' + name);
  if (typeof value === 'boolean') return Number(value);
  if (typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))) return value;
  throw new InvalidDraft('数值须为有限数：' + name);
}

function strings(name: string, value: unknown): string[] {
  if (!Array.isArray(value) || !value.every(item => typeof item === 'string')) {
    throw new InvalidDraft('字段须为文本列表：' + name);
  }
  return value;
}

function itemId(value: unknown): string {
  if (typeof value !== 'string' || !value.length) throw new InvalidDraft('缺少对象标识');
  return value;
}

function paging(value: number) {
  if (!Number.isSafeInteger(value) || value < 0) throw new InvalidDraft('分页参数须为非负整数');
  return value;
}

export function createCollection(db: DatabaseSync, module: string, model: Model) {
  const prefix = `${module}:${model.name}`;
  const main = `"${prefix}"`;
  const scalars = new Map<string, Scalar>();
  const lists = new Map<string, { defaults: string[]; values: string; links: string }>();
  const columns = ['id TEXT PRIMARY KEY NOT NULL'];
  const names = new Set(['id']);
  for (const [field, sample] of Object.entries(model.defaults)) {
    if (!/^[a-z][a-z0-9_]*$/i.test(field) || names.has(field.toLowerCase())) {
      throw new Error('无效或重复的模型字段：' + field);
    }
    names.add(field.toLowerCase());
    if (typeof sample === 'string' || typeof sample === 'number' || typeof sample === 'boolean') {
      scalarValue(field, sample, sample);
      scalars.set(field, sample);
      const type = typeof sample === 'string' ? 'TEXT' : typeof sample === 'number' ? 'REAL' : 'INTEGER';
      columns.push(`"${field}" ${type} NOT NULL`);
    } else {
      lists.set(field, { defaults: [...strings(field, sample)], values: `"${prefix}:${field}:values"`, links: `"${prefix}:${field}:links"` });
    }
  }
  db.exec(`CREATE TABLE IF NOT EXISTS ${main} (${columns.join(', ')})`);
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
      const item: Item = { id: row.id as string };
      for (const [field, sample] of scalars) item[field] = typeof sample === 'boolean' ? Boolean(row[field]) : row[field] as string | number;
      for (const field of lists.keys()) item[field] = [];
      items.set(item.id, item);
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

  function get(id: string) {
    const row = db.prepare(`SELECT * FROM ${main} WHERE id = ?`).get(itemId(id));
    return row ? hydrate([row])[0] : undefined;
  }

  function save(input: { id: string } & Record<string, unknown>) {
    const id = itemId(input.id);
    for (const name of Object.keys(input)) {
      if (name !== 'id' && !scalars.has(name) && !lists.has(name)) throw new InvalidDraft('未声明的模型字段：' + name);
    }
    const newItem = !db.prepare(`SELECT 1 FROM ${main} WHERE id = ?`).get(id);
    const fields = [...scalars.keys()].filter(field => newItem || Object.hasOwn(input, field));
    const params = fields.map(field => scalarValue(field, Object.hasOwn(input, field) ? input[field] : scalars.get(field), scalars.get(field)!));
    const changedLists = new Map<string, string[]>();
    for (const [field, { defaults }] of lists) {
      if (Object.hasOwn(input, field)) changedLists.set(field, strings(field, input[field]));
      else if (newItem && defaults.length) changedLists.set(field, defaults);
    }
    if (newItem) {
      const columns = ['id', ...fields].map(field => `"${field}"`);
      db.prepare(`INSERT INTO ${main} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(id, ...params);
    } else if (fields.length) {
      db.prepare(`UPDATE ${main} SET ${fields.map(field => `"${field}" = ?`).join(', ')} WHERE id = ?`).run(...params, id);
    }
    for (const [field, members] of changedLists) {
      const { links, values } = lists.get(field)!;
      db.prepare(`DELETE FROM ${links} WHERE owner = ?`).run(id);
      const insertValue = db.prepare(`INSERT INTO ${values}(value) VALUES (?) ON CONFLICT(value) DO NOTHING`);
      const link = db.prepare(`INSERT INTO ${links}(owner, position, member) SELECT ?, ?, id FROM ${values} WHERE value = ?`);
      for (const [position, value] of members.entries()) {
        insertValue.run(value);
        link.run(id, position, value);
      }
    }
  }

  function find({ where = {}, orderBy = {}, limit, offset = 0 }: Options = {}) {
    const conditions: string[] = [];
    const params: SQLInputValue[] = [];
    const index = new Map<string, string>();
    for (const [field, match] of Object.entries(where)) {
      const list = lists.get(field);
      if (list) {
        if (!match || typeof match.contains !== 'string') throw new InvalidDraft('文本列表筛选需要 contains：' + field);
        conditions.push(`id IN (SELECT l.owner FROM ${list.links} l JOIN ${list.values} v ON v.id = l.member WHERE v.value = ?)`);
        params.push(match.contains);
      } else {
        if (!scalars.has(field)) throw new InvalidDraft('无效的筛选字段：' + field);
        conditions.push(`"${field}" = ?`);
        params.push(scalarValue(field, match, scalars.get(field)!));
        index.set(field, 'asc');
      }
    }
    const order = new Map<string, string>();
    for (const [field, direction] of Object.entries(orderBy)) {
      if ((field !== 'id' && !scalars.has(field)) || (direction !== 'asc' && direction !== 'desc')) {
        throw new InvalidDraft('无效的排序：' + field);
      }
      order.set(field, direction);
    }
    if (!order.has('id')) order.set('id', 'asc');
    const terms = (parts: Map<string, string>) => [...parts].map(([name, dir]) => `"${name}" ${dir}`).join(', ');
    for (const [name, dir] of order) index.set(name, dir);
    if (index.size > 1) {
      const key = [...index].map(([name, dir]) => name + ':' + dir).join(':');
      db.exec(`CREATE INDEX IF NOT EXISTS "${prefix}:query:${key}" ON ${main} (${terms(index)})`);
    }
    const filter = conditions.length ? ' WHERE ' + conditions.join(' AND ') : '';
    return hydrate(db.prepare(`SELECT * FROM ${main}${filter} ORDER BY ${terms(order)} LIMIT ? OFFSET ?`)
      .all(...params, limit === undefined ? -1 : paging(limit), paging(offset)));
  }

  return { get, save, find, remove(id: string) { db.prepare(`DELETE FROM ${main} WHERE id = ?`).run(itemId(id)); } };
}

export type StoredModel = ReturnType<typeof createCollection>;
