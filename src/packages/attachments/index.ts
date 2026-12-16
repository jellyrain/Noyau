import { createHash } from 'node:crypto';
import { defineModel, InvalidDraft, type ProductModule } from '@rain-noyau/extension-contract';

const Original = defineModel('original', { digest: '', content: '' }, { unique: [['digest']] });

function digestOf(content: string) {
  const bytes = Buffer.from(content, 'base64');
  if (bytes.toString('base64') !== content) throw new InvalidDraft('附件内容须使用标准 Base64');
  return createHash('sha256').update(bytes).digest('hex');
}

function verifyAttachment(digest: string, content: string) {
  if (digestOf(content) !== digest) throw new InvalidDraft('附件内容校验失败');
}

function checkReference(ref: string) {
  if (typeof ref !== 'string' || !/^[0-9a-f]{64}$/.test(ref)) throw new InvalidDraft('无效的附件引用');
}

export function attachmentUrl(ref: string) {
  checkReference(ref);
  return '/api/attachments/' + ref;
}

export function createAttachmentsModule(fields: Readonly<Record<string, readonly string[]>>): ProductModule {
  return {
    id: 'attachments',
    models: [Original],
    attachmentFields: fields,
    verifyAttachment,
    operations: {
      save(input, use) {
        if (!input || typeof input !== 'object' || !('content' in input) || typeof input.content !== 'string') {
          throw new InvalidDraft('请提供附件内容');
        }
        const content = input.content;
        const digest = digestOf(content);
        use(Original).insertIgnore(['digest'], { digest, content });
        return digest;
      },
      read(input, use) {
        if (!input || typeof input !== 'object' || !('ref' in input) || typeof input.ref !== 'string') {
          throw new InvalidDraft('请提供附件引用');
        }
        checkReference(input.ref);
        const [item] = use(Original).get({ digest: input.ref });
        if (!item) return null;
        verifyAttachment(input.ref, item.content);
        return item.content;
      },
    },
  };
}
