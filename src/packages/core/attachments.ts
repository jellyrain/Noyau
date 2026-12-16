import { InvalidDraft, type Model, type SnapshotRecord } from '@rain-noyau/extension-contract';
import type { StoredModel } from './collection';
import type { RegisteredModule } from './modules';

export function* attachmentReferences(names: readonly string[], fields: Record<string, unknown>) {
  for (const name of names) {
    if (!Object.hasOwn(fields, name)) continue;
    const value = fields[name];
    if (value === null) continue;
    for (const ref of Array.isArray(value) ? value : [value]) {
      if (typeof ref !== 'string' || !/^[0-9a-f]{64}$/.test(ref)) throw new InvalidDraft('无效的附件引用：' + name);
      yield ref;
    }
  }
}

export function attachmentChecks(modules: readonly RegisteredModule[],
  sources: Map<string, { collection: StoredModel; model: Model }>) {
  const attachments = modules.find(module => module.attachmentFields);
  if (!attachments?.attachmentFields) return;
  const originals = sources.get('attachments:original')?.collection;
  const verify = attachments.verifyAttachment;
  if (!originals || !verify) throw new Error('请注册完整的附件模块');
  const declarations = new Map<StoredModel, readonly string[]>();
  for (const [name, fields] of Object.entries(attachments.attachmentFields)) {
    const source = sources.get(name);
    if (!source) throw new Error('未注册的附件引用模型：' + name);
    if (!Array.isArray(fields)) throw new Error('请指定附件引用字段列表：' + name);
    for (const field of fields) {
      const value = source.model.defaults[field];
      const type = typeof value === 'object' && 'kind' in value && value.kind === 'nullable' ? value.value : value;
      if (typeof type !== 'string' && !Array.isArray(type)) throw new Error('无效的附件引用字段：' + name + '.' + field);
    }
    declarations.set(source.collection, fields);
  }
  const readOriginal = (digest: string): SnapshotRecord => {
    const [item] = originals.get({ digest });
    if (!item || typeof item.content !== 'string') throw new InvalidDraft('缺少必需附件：' + digest);
    verify(digest, item.content);
    return { model: 'attachments:original', ref: item.$ref, fields: { digest, content: item.content } };
  };
  return {
    references(collection: StoredModel, fields: Record<string, unknown>) {
      return attachmentReferences(declarations.get(collection) ?? [], fields);
    },
    readOriginal,
    checkAll(requireReferences = false) {
      const checked = new Set<string>();
      for (const [collection, fields] of declarations) {
        for (const row of collection.scan()) {
          for (const digest of attachmentReferences(fields, row)) {
            if (checked.has(digest)) continue;
            readOriginal(digest);
            checked.add(digest);
          }
        }
      }
      if (requireReferences && checked.size !== originals.count({})) throw new InvalidDraft('导出包包含未引用的附件');
    },
    checkWrite(collection: StoredModel, fields: Record<string, unknown>) {
      const names = declarations.get(collection);
      if (!names) return;
      for (const digest of new Set(attachmentReferences(names, fields))) {
        if (!originals.count({ digest })) throw new InvalidDraft('缺少必需附件：' + digest);
      }
    },
  };
}
