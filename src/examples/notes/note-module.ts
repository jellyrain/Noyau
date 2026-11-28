import { defineModel, InvalidDraft, type ProductModule } from '@noyau/extension-contract';

const Note = defineModel('note', { title: '', body: '', tags: [], updatedAt: 0 });

function noteId(value: unknown) {
  if (typeof value !== 'string' || !value.length) throw new InvalidDraft('缺少笔记标识');
  return value;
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
    read(input, use) {
      const { title, body, tags } = use(Note).get(noteId(input)) ?? Note.defaults;
      return { title, body, tags };
    },
    save(input, use) {
      if (!input || typeof input !== 'object' || !('id' in input)) throw new InvalidDraft('缺少笔记标识');
      const id = noteId(input.id);
      if (!('title' in input) || typeof input.title !== 'string' ||
          !('body' in input) || typeof input.body !== 'string') throw new InvalidDraft('标题和正文须为文本');
      const note = { id, title: input.title, body: input.body, updatedAt: Date.now() };
      if (!('tags' in input)) return use(Note).save(note);
      if (!Array.isArray(input.tags) || !input.tags.every(tag => typeof tag === 'string' && tag.trim().length)) {
        throw new InvalidDraft('标签须为非空文本');
      }
      use(Note).save({ ...note, tags: [...new Set<string>(input.tags)] });
    },
    list(input, use) {
      const filter = input ?? {};
      if (typeof filter !== 'object' || Array.isArray(filter)) throw new InvalidDraft('列表参数须为对象');
      const tag = 'tag' in filter ? filter.tag : undefined;
      if (tag !== undefined && (typeof tag !== 'string' || !tag.trim())) throw new InvalidDraft('标签须为非空文本');
      const notes = use(Note).find({
        where: tag === undefined ? {} : { tags: { contains: tag } },
        orderBy: { updatedAt: 'desc' },
        limit: 'limit' in filter ? pageNumber(filter.limit, 1, 100) : 20,
        offset: 'offset' in filter ? pageNumber(filter.offset, 0) : 0,
      });
      return notes.map(({ id, title, updatedAt }) => ({ id, title, updatedAt }));
    },
  },
};
