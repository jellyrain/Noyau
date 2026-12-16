const { join } = require('node:path');
const { defineModel } = require('../../packages/extension-contract');
const { attachmentUrl, createAttachmentsModule } = require('../../packages/attachments');

const Note = defineModel('note', { title: '', photo: '', source: '' });

function createPhotoProduct(page = join(__dirname, 'ui')) {
  return {
    page,
    maxDraftBytes: 8 * 1024 * 1024,
    modules: [
      {
        id: 'notes', models: [Note],
        operations: {
          save(input, use) { return use(Note).create(input); },
          list(_, use) {
            return use(Note).get({}, { orderBy: { title: 'asc', photo: 'asc' } })
              .map(note => ({ ...note, url: attachmentUrl(note.photo) }));
          },
        },
      },
      createAttachmentsModule({ 'notes:note': ['photo'] }),
    ],
  };
}

module.exports = { createPhotoProduct };
