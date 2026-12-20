const { join } = require('node:path')
const notes = require('./notes.cjs')

module.exports = {
  page: join(__dirname, 'ui'),
  modules: [notes],
}
