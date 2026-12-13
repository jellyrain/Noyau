const { packServer } = require('@rain-noyau/server/pack');

packServer({
  project: __dirname,
  product: 'notes',
  entry: 'product.cjs',
  upgrade: { directory: '.noyau/notes' },
  output: process.argv[2],
});
