import { randomUUID } from 'node:crypto';
import { open, rename, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { InvalidDraft, type Json, type ModelSnapshot, type ProductModule, type SnapshotRecord } from '@rain-noyau/extension-contract';

type FieldTags = readonly string[] | ((record: SnapshotRecord) => readonly string[]);

export interface TransferOptions {
  product: string;
  file: string;
  defaultTags: readonly string[];
  fields: Readonly<Record<string, Readonly<Record<string, FieldTags>>>>;
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

async function publish(file: string, product: string, records: Iterable<SnapshotRecord>) {
  const temporary = file + '.' + randomUUID() + '.tmp';
  const handle = await open(temporary, 'wx', 0o600);
  let count = 0;
  const writeLine = (value: object) => handle.writeFile(JSON.stringify(value) + '\n');
  try {
    try {
      await writeLine({ format: 1, product });
      for (const record of records) {
        await writeLine(record);
        count++;
      }
      await writeLine({ count });
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporary, file);
    return count;
  } finally {
    await rm(temporary, { force: true });
  }
}

function parseLine(line: string): Record<string, unknown> {
  let value: unknown;
  try { value = JSON.parse(line); }
  catch { throw new InvalidDraft('无法读取导出包格式'); }
  if (!object(value)) throw new InvalidDraft('导出包记录须为对象');
  return value;
}

function recordFrom(row: Record<string, unknown>, options: TransferOptions): SnapshotRecord {
  if (typeof row.model !== 'string' || !Object.hasOwn(options.fields, row.model) ||
      typeof row.ref !== 'string' || !object(row.fields)) {
    throw new InvalidDraft('导出包记录无效');
  }
  const allowed = options.fields[row.model];
  const names = Object.keys(row.fields);
  if (!names.length || names.some(name => !Object.hasOwn(allowed, name) ||
      (typeof allowed[name] !== 'function' && !allowed[name].length))) {
    throw new InvalidDraft('导出包包含未标记的字段');
  }
  return { model: row.model, ref: row.ref, fields: row.fields as Record<string, Json> };
}

async function importFile(file: string, options: TransferOptions, snapshot: ModelSnapshot) {
  const handle = await open(file, 'r').catch(error => {
    if (error.code === 'ENOENT') throw new InvalidDraft('找不到要导入的导出包');
    throw error;
  });
  try {
    const lines = handle.readLines();
    const iterator = lines[Symbol.asyncIterator]();
    try {
      const first = await iterator.next();
      if (first.done) throw new InvalidDraft('空的导出包');
      const header = parseLine(first.value);
      if (header.format !== 1 || header.product !== options.product) throw new InvalidDraft('导出包格式或产品不匹配');
      const insert = snapshot.restoreIntoEmpty();
      let count = 0;
      for await (const line of iterator) {
        const row = parseLine(line);
        if (Object.hasOwn(row, 'count')) {
          if (row.count !== count || !(await iterator.next()).done) throw new InvalidDraft('导出包记录数不符');
          return count;
        }
        insert(recordFrom(row, options));
        count++;
      }
      throw new InvalidDraft('导出包不完整');
    } finally {
      lines.close();
    }
  } finally {
    await handle.close();
  }
}

function *selectRecords(snapshot: ModelSnapshot, rules: TransferOptions['fields'], selected: Set<string>) {
  const matches = (tags: readonly string[]) => tags.some(tag => selected.has(tag));
  for (const [model, fields] of Object.entries(rules)) {
    const candidates = Object.entries(fields).filter(([, tags]) => typeof tags === 'function' || matches(tags));
    if (!candidates.length || !selected.size) continue;
    for (const row of snapshot.read(model)) {
      const entries = candidates.filter(([, tags]) => typeof tags !== 'function' || matches(tags(row)));
      if (!entries.length) continue;
      const values = entries.map(([name]) => {
        if (!Object.hasOwn(row.fields, name)) throw new Error('未声明的模型字段：' + model + '.' + name);
        return [name, row.fields[name]];
      });
      yield { ...row, fields: Object.fromEntries(values) };
    }
  }
}

export function createTransferModule(options: TransferOptions): ProductModule {
  const file = resolve(options.file);
  return {
    id: 'transfer',
    snapshotModels: Object.keys(options.fields),
    operations: {
      async export(input, _use, snapshot) {
        if (!snapshot) throw new Error('请在产品会话中导出');
        const tags = input === null ? options.defaultTags : input;
        if (!Array.isArray(tags) || !tags.every(tag => typeof tag === 'string')) throw new InvalidDraft('请选择导出标记');
        const records = selectRecords(snapshot, options.fields, new Set(tags));
        return publish(file, options.product, records);
      },
      async import(_input, _use, snapshot) {
        if (!snapshot) throw new Error('请在产品会话中导入');
        return importFile(file, options, snapshot);
      },
    },
  };
}
