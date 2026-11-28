import { InvalidDraft, type ProductModule } from '@noyau/extension-contract';

function noteId(value: unknown) {
  if (typeof value !== 'string' || !value.length) throw new InvalidDraft('缺少笔记标识');
  return value;
}

export const noteModule: ProductModule = {
  id: 'notes',
  operations: {
    read(id, store) {
      return store.get(noteId(id)) ?? { title: '', body: '' };
    },
    save(draft, store) {
      if (!draft || typeof draft !== 'object' || !('id' in draft)) throw new InvalidDraft('缺少笔记标识');
      const id = noteId(draft.id);
      if (!('title' in draft) || typeof draft.title !== 'string' ||
          !('body' in draft) || typeof draft.body !== 'string') {
        throw new InvalidDraft('标题和正文须为文本');
      }
      store.set(id, { title: draft.title, body: draft.body });
    },
  },
};
