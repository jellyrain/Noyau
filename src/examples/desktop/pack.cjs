const { packDesktop } = require('@rain-noyau/desktop/pack');

packDesktop({
  project: __dirname,
  product: 'notes',
  entry: 'product.cjs',
  upgrade: { directory: '.noyau/notes' },
  output: process.argv[2],
});
