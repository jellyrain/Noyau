const { packServer } = require('@rain-noyau/server/pack');

module.exports = output => packServer({
  project: __dirname,
  product: 'notes',
  entry: 'product.cjs',
  upgrade: { directory: '.noyau/notes' },
  output,
});

if (require.main === module) module.exports(process.argv[2]);
