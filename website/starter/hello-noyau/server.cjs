const { join } = require('node:path')
const { serve } = require('@rain-noyau/server')
const product = require('./product.cjs')

serve(product, join(__dirname, 'data')).then(server => {
  let closing
  const stop = () => { closing ??= server.close() }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  console.log(server.url)
})
