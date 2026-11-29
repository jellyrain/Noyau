import { defineModel, InvalidDraft, objectRef, type ProductModule, type Where } from '@rain-noyau/extension-contract';

const Note = defineModel('note', { title: '', body: '', tags: [], attachments: [], updatedAt: 0 });

function noteWhere(input: unknown): Where<typeof Note.defaults> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InvalidDraft('需要笔记筛选条件');
  return input;
}

function noteFields(input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InvalidDraft('需要笔记字段');
  const fields: { title?: string; body?: string; tags?: string[]; attachments?: string[]; updatedAt: number } = { updatedAt: Date.now() };
  for (const [name, value] of Object.entries(input)) {
    if (name === 'title' || name === 'body') {
      if (typeof value !== 'string') throw new InvalidDraft('标题和正文须为文本');
      fields[name] = value;
    } else if (name === 'tags') {
      if (!Array.isArray(value) || !value.every(tag => typeof tag === 'string' && tag.trim().length)) {
        throw new InvalidDraft('标签须为非空文本');
      }
      fields.tags = [...new Set<string>(value)];
    } else if (name === 'attachments') {
      if (!Array.isArray(value) || !value.every(item => typeof item === 'string' && Buffer.from(item, 'base64').toString('base64') === item)) {
        throw new InvalidDraft('附件须为 Base64 编码的字节列表');
      }
      fields.attachments = value;
    } else {
      throw new InvalidDraft('未知的笔记字段：' + name);
    }
  }
  return fields;
}

function pageNumber(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new InvalidDraft('分页参数超出范围');
  }
  return value;
}

export const noteModule: ProductModule = {
  id: 'notes',
  models: [Note],
  operations: {
    save(input, use) {
      if (!input || typeof input !== 'object' || !('target' in input) || !('changes' in input)) {
        throw new InvalidDraft('需要保存目标和笔记字段');
      }
      const notes = use(Note);
      const changes = noteFields(input.changes);
      if (input.target === null) return notes.create(changes);
      const target = objectRef(input.target);
      return notes.update(target, changes) ? notes.get(target)[0] : null;
    },
    create(input, use) {
      return use(Note).create(noteFields(input));
    },
    get(input, use) {
      return use(Note).get(noteWhere(input));
    },
    update(input, use) {
      if (!input || typeof input !== 'object' || !('where' in input) || !('changes' in input)) {
        throw new InvalidDraft('需要笔记筛选条件和修改的字段');
      }
      return use(Note).update(noteWhere(input.where), noteFields(input.changes));
    },
    remove(input, use) {
      return use(Note).remove(noteWhere(input));
    },
    list(input, use) {
      const filter = input ?? {};
      if (typeof filter !== 'object' || Array.isArray(filter)) throw new InvalidDraft('列表参数须为对象');
      const tag = 'tag' in filter ? filter.tag : undefined;
      if (tag !== undefined && (typeof tag !== 'string' || !tag.trim())) throw new InvalidDraft('标签须为非空文本');
      const where = tag === undefined ? {} : { tags: { contains: tag } };
      const notes = use(Note).get(where, {
        orderBy: { updatedAt: 'desc' },
        limit: 'limit' in filter ? pageNumber(filter.limit, 1, 100) : 20,
        offset: 'offset' in filter ? pageNumber(filter.offset, 0) : 0,
      });
      return notes.map(note => ({ ...objectRef(note), title: note.title, updatedAt: note.updatedAt }));
    },
  },
};
