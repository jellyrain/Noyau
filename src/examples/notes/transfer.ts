import { basename, resolve } from 'node:path';
import { defineModel, InvalidDraft, objectRef, type ProductModule } from '@rain-noyau/extension-contract';
import { createTransferModule } from '@rain-noyau/transfer';

const Delivery = defineModel('state', { address: '', channelKey: '', queued: [], progress: 0 });
const choices = [
  { tag: '笔记', description: '标题、正文、标签和附件', selected: true },
  { tag: '设置', description: '可跨机器的渠道地址和渠道 key', selected: true },
  { tag: '凭据', description: '渠道 key', selected: false },
  { tag: '发送队列', description: '已排队的发送', selected: false },
  { tag: '任务进度', description: '源机器上的处理进度', selected: false },
];

export const deliveryModule: ProductModule = {
  id: 'delivery',
  models: [Delivery],
  operations: {
    read(_, use) { return use(Delivery).get({})[0] ?? null; },
    save(input, use) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InvalidDraft('需要发送设置字段');
      const state = use(Delivery);
      const previous = state.get({})[0];
      if (previous) state.update(objectRef(previous), input);
      else state.create(input);
    },
  },
};

export function notesTransfer(directory: string): ProductModule {
  const file = resolve(directory) + '.noyau-export.jsonl';
  const defaultTags = choices.filter(choice => choice.selected).map(choice => choice.tag);
  const module = createTransferModule({
    product: 'noyau-example-notes',
    file,
    defaultTags,
    requireEncryption: tags => tags.includes('设置') || tags.includes('凭据'),
    fields: {
      'notes:note': { title: ['笔记'], body: ['笔记'], tags: ['笔记'], updatedAt: ['笔记'], attachments: ['笔记'] },
      'delivery:state': { address: ['设置'], channelKey: ['设置', '凭据'], queued: ['发送队列'], progress: ['任务进度'] },
    },
  });
  return { ...module, operations: { ...module.operations, choices: () => ({ choices, defaultTags, fileName: basename(file) }) } };
}
