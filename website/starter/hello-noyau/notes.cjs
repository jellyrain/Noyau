const { defineModel, InvalidDraft, objectRef } = require('@rain-noyau/extension-contract')

const Note = defineModel('note', { body: '' })

module.exports = {
  id: 'notes',
  models: [Note],
  observable: ['read'],
  operations: {
    read(_, use) {
      return use(Note).get({}, { limit: 1 })[0]?.body ?? ''
    },
    save(input, use) {
      if (typeof input?.body !== 'string') {
        throw new InvalidDraft('正文必须是文字')
      }
      const notes = use(Note)
      const [current] = notes.get({}, { limit: 1 })
      if (current) notes.update(objectRef(current), { body: input.body })
      else notes.create({ body: input.body })
      return input.body
    },
  },
}
