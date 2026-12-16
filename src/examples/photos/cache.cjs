const { createCacheModule } = require('../../packages/cache');
const { InvalidDraft } = require('../../packages/extension-contract');

const sizes = { thumbnail: 96, preview: 320 };

function withPhotoCache(product) {
  const cache = createCacheModule(Object.keys(sizes));
  const notes = product.modules.find(module => module.id === 'notes');
  const [Note] = notes.models;
  notes.management = [...(notes.management ?? []), 'preview'];
  notes.actions = {
    ...notes.actions,
    async preview(input, context) {
      const { photo, category, content } = input ?? {};
      if (typeof photo !== 'string' || !/^[a-f0-9]{64}$/.test(photo) || !Object.hasOwn(sizes, category)) {
        throw new InvalidDraft('请指定原图和预览尺寸');
      }
      const bytes = content === undefined ? null : Buffer.from(String(content), 'base64');
      if (bytes && (bytes.length < 24 || bytes.toString('base64') !== content ||
          bytes.readBigUInt64BE() !== 0x89504e470d0a1a0an ||
          bytes.readUInt32BE(16) > sizes[category] || bytes.readUInt32BE(20) > sizes[category])) {
        throw new InvalidDraft('预览图需使用指定尺寸以内的 PNG');
      }
      await context.transaction(use => {
        if (!use(Note).count({ photo })) throw new InvalidDraft('请先保存笔记');
      });
      return cache.withFile(context, category, photo, () => bytes, data => Buffer.from(data).toString('base64'));
    },
  };
  product.managementAccess = {
    ...product.managementAccess,
    notes: { ...product.managementAccess?.notes, preview: 'local' },
    cache: { stats: 'local', clear: 'local', setCapacity: 'local' },
  };
  product.modules.push(cache);
  return product;
}

module.exports = { withPhotoCache };
