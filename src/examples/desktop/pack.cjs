const { packDesktop } = require('@rain-noyau/desktop/pack');

module.exports = output => packDesktop({
  project: __dirname,
  product: 'notes',
  entry: 'product.cjs',
  upgrade: { directory: '.noyau/notes' },
  output,
});

if (require.main === module) module.exports(process.argv[2]);
