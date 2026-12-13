const { packDesktop } = require('@rain-noyau/desktop/pack');

packDesktop({
  project: __dirname,
  product: 'notes',
  entry: 'index.cjs',
  output: process.argv[2],
});
