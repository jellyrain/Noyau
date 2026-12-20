const { join } = require('node:path')
const { runDesktop } = require('@rain-noyau/desktop')
const product = require('./product.cjs')

runDesktop(product, join(__dirname, 'data'))
