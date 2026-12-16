const { join } = require('node:path');
const { createProduct } = require('./product.cjs');

async function main() {
  const directory = join(__dirname, '../../../dist/desktop-push');
  if (process.versions.electron) {
    if (process.platform === 'win32') require('electron').app.setAppUserModelId(process.execPath);
    await require('../../packages/desktop').runDesktop(createProduct(), directory);
  } else {
    const server = await require('../../packages/server').serve(createProduct(), directory, 0);
    console.log(server.url);
    process.once('SIGINT', () => server.close());
  }
}

main().catch(error => { console.error(error); process.exit(1); });
