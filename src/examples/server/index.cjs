const { parseArgs } = require('node:util');
const { defaultDirectory, createNotesProduct } = require('@noyau-example/notes');
const { serve } = require('@rain-noyau/server');

const { positionals, values } = parseArgs({
  allowPositionals: true, options: { ui: { type: 'string' }, 'onebot-config': { type: 'string' } },
});
const [directory = defaultDirectory, port = '3210'] = positionals;
serve(createNotesProduct(values.ui, directory, values['onebot-config']), directory, Number(port)).then(server => {
  let closing;
  const stop = () => { closing ??= server.close().then(() => console.log('已停服')); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  console.log(`notes ${require('./package.json').version} · Node.js ${process.versions.node} · ${process.arch}`);
  console.log(server.url);
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
