const { packServer } = require('@rain-noyau/server/pack');

packServer({
  project: __dirname,
  product: 'notes',
  entry: 'index.cjs',
  output: process.argv[2],
});
