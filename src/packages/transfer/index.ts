import { createHash, randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import { open, rename, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { InvalidDraft, NonEmptyDirectory, type CredentialEntry, type Json, type ModelSnapshot, type ProductModule, type SnapshotRecord } from '@rain-noyau/extension-contract';
import { packageLines, writePackage } from './envelope';

type FieldTags = readonly string[] | ((record: SnapshotRecord) => readonly string[]);
type FieldSelection = Readonly<Record<string, readonly string[]>>;

export interface ExportConversionStep {
  required: FieldSelection;
  convert(records: SnapshotRecord[]): SnapshotRecord[];
}

export interface TransferOptions {
  product: string;
  credentials?: boolean;
  confirmImport?: boolean;
  file: string;
  defaultTags: readonly string[];
  dataVersion?: number;
  conversion?: {
    steps: Readonly<Record<number, ExportConversionStep>>;
    previewFields: FieldSelection;
  };
  requireEncryption?: (tags: readonly string[]) => boolean;
  fields: Readonly<Record<string, Readonly<Record<string, FieldTags>>>>;
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

async function publish(file: string, options: TransferOptions, records: Iterable<SnapshotRecord>,
  passphrase?: string, credentials?: CredentialEntry[]) {
  const temporary = file + '.' + randomUUID() + '.tmp';
  const handle = await open(temporary, 'wx', 0o600);
  let count = 0;
  function* lines() {
    const hash = createHash('sha256');
    const header = JSON.stringify({
      format: credentials ? 3 : 2, product: options.product, dataVersion: options.dataVersion ?? 1, credentials,
    }) + '\n';
    hash.update(header);
    yield header;
    for (const record of records) {
      const line = JSON.stringify(record) + '\n';
      hash.update(line);
      yield line;
      count++;
    }
    yield JSON.stringify({ count, sha256: hash.digest('hex') }) + '\n';
  }
  try {
    try {
      await writePackage(handle, lines(), passphrase);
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

function parseRecord(row: unknown, message = '导出包记录无效'): SnapshotRecord {
  if (!object(row) || typeof row.model !== 'string' || typeof row.ref !== 'string' || !object(row.fields)) {
    throw new InvalidDraft(message);
  }
  return { model: row.model, ref: row.ref, fields: row.fields as Record<string, Json> };
}

function recordFrom(row: SnapshotRecord, options: TransferOptions, snapshot: ModelSnapshot): SnapshotRecord {
  if (snapshot.withAttachments && row.model === 'attachments:original') {
    const { digest, content } = row.fields;
    if (typeof digest !== 'string' || typeof content !== 'string' || Object.keys(row.fields).length !== 2) {
      throw new InvalidDraft('无效的附件记录');
    }
    return { model: row.model, ref: row.ref, fields: { digest, content } };
  }
  if (!Object.hasOwn(options.fields, row.model)) throw new InvalidDraft('导出包记录无效');
  const allowed = options.fields[row.model];
  const names = Object.keys(row.fields);
  if (!names.length || names.some(name => !Object.hasOwn(allowed, name) ||
      (typeof allowed[name] !== 'function' && !allowed[name].length))) {
    throw new InvalidDraft('导出包包含未标记的字段');
  }
  return row;
}

function previewRecords(records: Iterable<SnapshotRecord>, selection: FieldSelection) {
  const selected = [];
  for (const { model, ref, fields } of records) {
    if (model === 'attachments:original' || !Object.hasOwn(selection, model)) continue;
    const values = Object.entries(fields).filter(([name]) => selection[model].includes(name));
    if (values.length) selected.push({ model, ref, fields: Object.fromEntries(values) });
  }
  return selected;
}

function convertRecords(records: SnapshotRecord[], from: number, to: number, steps: Readonly<Record<number, ExportConversionStep>>) {
  const originals = records.filter(row => row.model === 'attachments:original');
  records = records.filter(row => row.model !== 'attachments:original');
  for (let version = from; version < to; version++) {
    const step = steps[version];
    if (!step) throw new InvalidDraft(`缺少资料版本 v${version} 到 v${version + 1} 的转换步骤`);
    for (const [model, names] of Object.entries(step.required)) {
      const rows = records.filter(record => record.model === model);
      if (!rows.length) throw new InvalidDraft(`资料版本 v${version} 缺少必需记录：${model}`);
      for (const name of names) {
        if (rows.some(row => !Object.hasOwn(row.fields, name))) {
          throw new InvalidDraft(`资料版本 v${version} 缺少必需字段：${model}.${name}`);
        }
      }
    }
    try {
      const result = step.convert(records);
      const invalid = `资料版本 v${version} 的转换结果无效`;
      if (!Array.isArray(result)) throw new InvalidDraft(invalid);
      records = Array.from(result, row => parseRecord(row, invalid));
      if (records.some(row => row.model === 'attachments:original')) throw new InvalidDraft('转换步骤不能写入附件原件');
    } catch (error) {
      if (error instanceof InvalidDraft) throw error;
      throw new InvalidDraft(`资料版本 v${version} 转换失败`, { cause: error });
    }
  }
  return records.concat(originals);
}

function changedPackage() {
  return new NonEmptyDirectory('导出包已变化，请重新预览并确认');
}

function identity(info: import('node:fs').BigIntStats) {
  return [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':');
}

type PackageVersion = { identity: string; fingerprint?: string; conversion?: string };

function checkVersion(expected: PackageVersion | undefined, actual: PackageVersion) {
  if (!expected) return;
  if (expected.identity !== actual.identity ||
      (actual.fingerprint !== undefined && expected.fingerprint !== actual.fingerprint)) throw changedPackage();
  if (actual.conversion !== undefined && expected.conversion !== actual.conversion) {
    throw new NonEmptyDirectory('转换结果已变化，请重新预览并确认');
  }
}

function checkFile(file: string, version: PackageVersion) {
  let latest;
  try { latest = statSync(file, { bigint: true }); }
  catch { throw changedPackage(); }
  checkVersion(version, { identity: identity(latest) });
}

async function importFile(file: string, options: TransferOptions, snapshot: ModelSnapshot, replace: boolean,
  passphrase?: string, preview?: (record: SnapshotRecord, converted?: boolean) => void, expected?: PackageVersion) {
  const handle = await open(file, 'r').catch(error => {
    if (expected) throw changedPackage();
    if (error.code === 'ENOENT') throw new InvalidDraft('找不到要导入的导出包');
    throw error;
  });
  try {
    let encrypted = false;
    const version: PackageVersion = { identity: identity(await handle.stat({ bigint: true })) };
    checkVersion(expected, version);
    const fingerprint = createHash('sha256');
    const iterator = packageLines(handle, passphrase, () => { encrypted = true; }, fingerprint);
    try {
      const first = await iterator.next();
      if (first.done) throw new InvalidDraft('空的导出包');
      const header = parseLine(first.value);
      if (header.product !== options.product) throw new InvalidDraft('导出包产品不匹配');
      const withCredentials = header.format === 3;
      if (withCredentials && (!options.credentials || (preview ? !snapshot.previewCredentials : !snapshot.restoreCredentials) || !encrypted || !passphrase?.trim())) {
        throw new InvalidDraft('请通过启用凭据迁移的产品恢复加密包');
      }
      if (!withCredentials && (Object.hasOwn(header, 'credentials') || (header.format !== 1 && header.format !== 2))) {
        throw new InvalidDraft('导出包格式不匹配');
      }
      const legacy = header.format === 1;
      const from = legacy ? 1 : header.dataVersion;
      const to = options.dataVersion ?? 1;
      if ((legacy && Object.hasOwn(header, 'dataVersion')) || typeof from !== 'number' || !Number.isSafeInteger(from) || from < 1) {
        throw new InvalidDraft('导出包资料版本无效');
      }
      if (from > to) throw new InvalidDraft(`导出包资料版本 v${from} 高于当前资料版本 v${to}`);
      if (legacy && preview) throw new InvalidDraft('请先将旧格式包导入空资料目录并重新导出');
      if (from < to && !preview && !expected) throw new InvalidDraft('跨资料版本恢复须先预览并确认整份替换');
      const pending: SnapshotRecord[] | undefined = from < to ? [] : undefined;
      const hash = createHash('sha256').update(first.value + '\n');
      if (withCredentials && !replace) snapshot.restoreIntoEmpty();
      const insert = preview ?? beginImport(snapshot, legacy, replace || withCredentials);
      let count = 0;
      for await (const line of iterator) {
        const row = parseLine(line);
        if (Object.hasOwn(row, 'count')) {
          if (row.count !== count || !(await iterator.next()).done) throw new InvalidDraft('导出包记录数不符');
          if (legacy ? Object.hasOwn(row, 'sha256') : row.sha256 !== hash.digest('hex')) throw new InvalidDraft('导出包完整性校验失败');
          version.fingerprint = fingerprint.digest('hex');
          if (preview || expected) checkFile(file, version);
          checkVersion(expected, version);
          const included = preview && withCredentials ? snapshot.previewCredentials!(header.credentials) : [];
          const converted = pending && convertRecords(pending, from, to, options.conversion?.steps ?? {})
            .map(record => recordFrom(record, options, snapshot));
          if (converted) {
            if (preview) {
              if (!snapshot.validateReplacement) throw new InvalidDraft('请通过支持转换校验的运行端预览');
              snapshot.validateReplacement(converted);
            }
            const digest = createHash('sha256');
            for (const record of converted) digest.update(JSON.stringify(record) + '\n');
            version.conversion = digest.digest('hex');
            checkVersion(expected, version);
            for (const record of converted) insert(record, true);
          }
          if (!preview && withCredentials) await snapshot.restoreCredentials!(header.credentials);
          return { count: converted?.length ?? count, version, encrypted, included, from, to, converted };
        }
        hash.update(line + '\n');
        const record = parseRecord(row);
        if (pending) pending.push(record);
        else insert(recordFrom(record, options, snapshot));
        count++;
      }
      throw new InvalidDraft('导出包不完整');
    } finally {
      await iterator.return(undefined);
    }
  } finally {
    await handle.close();
  }
}

function beginImport(snapshot: ModelSnapshot, legacy: boolean, replace: boolean) {
  if (replace && !legacy) return snapshot.replaceAll();
  try { return snapshot.restoreIntoEmpty(); }
  catch (error) {
    if (legacy && error instanceof NonEmptyDirectory) {
      throw new InvalidDraft('旧格式包缺少完整性校验，请先导入空资料目录并重新导出');
    }
    throw error;
  }
}

function *selectRecords(snapshot: ModelSnapshot, rules: TransferOptions['fields'], selected: Set<string>) {
  const missing = new Set<string>();
  const matches = (tags: readonly string[]) => tags.some(tag => selected.has(tag));
  for (const [model, fields] of Object.entries(rules)) {
    const candidates = Object.entries(fields).filter(([, tags]) => typeof tags === 'function' || matches(tags));
    if (!candidates.length || !selected.size) continue;
    const keys = snapshot.keyFields(model);
    for (const row of snapshot.read(model)) {
      const entries = candidates.filter(([, tags]) => typeof tags !== 'function' || matches(tags(row)));
      if (!entries.length) continue;
      const values = entries.map(([name]) => {
        if (!Object.hasOwn(row.fields, name)) throw new Error('未声明的模型字段：' + model + '.' + name);
        return [name, row.fields[name]];
      });
      const selectedFields = Object.fromEntries(values);
      for (const key of keys) {
        if (!Object.hasOwn(selectedFields, key)) missing.add(model + '.' + key);
      }
      if (!missing.size) yield { ...row, fields: selectedFields };
    }
  }
  if (missing.size) throw new InvalidDraft('缺少业务唯一键字段：' + [...missing].sort().join('、'));
}

function summary(counts: Record<string, number>) {
  const { 'attachments:original': attachments = 0, ...models } = counts;
  const records = Object.values(models).reduce((total, count) => total + count, 0);
  return { records, models, attachments };
}

function confirmation(input: unknown) {
  if (!object(input) || typeof input.token !== 'string') throw new NonEmptyDirectory('请先预览并确认整份替换');
  return input.token;
}

async function previewFile(file: string, options: TransferOptions, snapshot: ModelSnapshot, passphrase?: string) {
  if (!snapshot.previewReplacement) throw new InvalidDraft('请通过授权操作预览');
  const counts: Record<string, number> = {};
  const refs = new Set<string>();
  const tasks: string[] = [];
  const messages: string[] = [];
  const rescheduledPlans: string[] = [];
  const { version, encrypted, included, from, to, converted } = await importFile(file, options, snapshot, true, passphrase, (record, converted) => {
    const { model, ref } = record;
    counts[model] = (counts[model] ?? 0) + 1;
    const effect = snapshot.previewRestore?.(record, converted);
    if (effect === 'reschedulePlan') rescheduledPlans.push(ref);
    else if (effect === 'skipTask') tasks.push(ref);
    else if (effect === 'skipMessage') messages.push(ref);
    else if (effect) refs.add(effect.credentialRef);
  });
  const selection = options.conversion?.previewFields ?? {};
  const conversion = converted && {
    from, to, incoming: previewRecords(converted, selection),
    removed: Object.keys(selection).flatMap(model => previewRecords(snapshot.read(model), selection)),
  };
  const { token, models, files } = snapshot.previewReplacement(file, JSON.stringify(version));
  for (const ref of included) refs.delete(ref);
  return {
    ...(conversion && { conversion }),
    token, encrypted, credentials: { included, referencesOnly: [...refs] },
    incoming: summary(counts), removed: { ...summary(models), files },
    skipped: { tasks, messages }, rescheduledPlans,
  };
}

export function createTransferModule(options: TransferOptions): ProductModule {
  const version = options.dataVersion ?? 1;
  if (!Number.isSafeInteger(version) || version < 1) throw new RangeError('资料版本须为正整数');
  const file = resolve(options.file);

  async function exportFile(input: unknown, snapshot: ModelSnapshot | undefined, includeCredentials: boolean) {
    if (!snapshot) throw new Error('请在产品会话中导出');
    const tags = object(input) ? (input.tags ?? options.defaultTags) : input === null ? options.defaultTags : input;
    if (!Array.isArray(tags) || !tags.every(tag => typeof tag === 'string')) throw new InvalidDraft('请选择导出标记');
    const passphrase = readPassphrase(input);
    if (options.requireEncryption?.(tags) && !passphrase) throw new InvalidDraft('所选导出标记需要口令');
    let credentials: CredentialEntry[] | undefined;
    if (includeCredentials) {
      if (!passphrase?.trim()) throw new InvalidDraft('带凭据导出需要口令');
      const refs = object(input) && input.credentials;
      if (!snapshot.exportCredentials || !Array.isArray(refs) || !refs.length ||
          !refs.every(ref => typeof ref === 'string') || new Set(refs).size !== refs.length) {
        throw new InvalidDraft('请选择可迁移的凭据');
      }
      credentials = await snapshot.exportCredentials(refs);
    } else if (object(input) && Object.hasOwn(input, 'credentials')) {
      throw new InvalidDraft('请使用带凭据导出操作');
    }
    if (snapshot.withAttachments && Object.hasOwn(options.fields, 'attachments:original')) {
      throw new InvalidDraft('请为业务记录的附件引用字段指定导出标记');
    }
    const records = selectRecords(snapshot, options.fields, new Set(tags));
    return publish(file, options, snapshot.withAttachments?.(records) ?? records, passphrase, credentials);
  }

  return {
    id: 'transfer',
    requires: options.credentials ? ['credentials'] : [],
    management: [
      ...(options.credentials ? ['exportCredentials'] : []),
      'import',
      ...(options.confirmImport ? ['preview', 'cancelImport'] : []),
    ],
    allowEmptyImport: !options.confirmImport && !options.credentials,
    snapshotModels: [...Object.keys(options.fields), ...Object.keys(options.conversion?.previewFields ?? {})],
    operations: {
      ...(options.confirmImport && {
        async preview(input, _use, snapshot) {
          if (!snapshot) throw new Error('请在产品会话中预览');
          if (snapshot.selectedFile === null) return null;
          return previewFile(snapshot.selectedFile ?? file, options, snapshot, readPassphrase(input));
        },
        cancelImport(input, _use, snapshot) {
          if (!snapshot?.cancelReplacement) throw new InvalidDraft('请通过授权操作取消');
          snapshot.cancelReplacement(confirmation(input));
        },
      }),
      ...(options.credentials && {
        exportCredentials(input, _use, snapshot) { return exportFile(input, snapshot, true); },
      }),
      export(input, _use, snapshot) { return exportFile(input, snapshot, false); },
      async import(input, _use, snapshot) {
        if (!snapshot) throw new Error('请在产品会话中导入');
        if (options.confirmImport) {
          if (!snapshot.confirmReplacement) throw new InvalidDraft('请通过授权操作恢复');
          const selected = snapshot.confirmReplacement(confirmation(input), (file, version) => checkFile(file, JSON.parse(version)));
          return (await importFile(selected.file, options, snapshot, true, readPassphrase(input), undefined, JSON.parse(selected.version))).count;
        }
        return (await importFile(file, options, snapshot, object(input) && input.replace === true, readPassphrase(input))).count;
      },
    },
  };
}

function readPassphrase(input: unknown) {
  if (!object(input) || input.passphrase === undefined) return undefined;
  if (typeof input.passphrase !== 'string' || !input.passphrase.length) throw new InvalidDraft('请输入非空口令');
  return input.passphrase;
}
