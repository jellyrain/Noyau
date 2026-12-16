const { join } = require('node:path');
const { createQQProduct, simulateQQ } = require('./product.cjs');

async function main() {
  const service = await simulateQQ((target, message) => console.log('本机模拟收件', target, message));
  const product = createQQProduct(service.url);
  const directory = join(__dirname, '../../../dist/qq-bot');
  if (process.versions.electron) {
    const { app } = require('electron');
    app.once('will-quit', service.close);
    await require('../../packages/desktop').runDesktop(product, directory);
  } else {
    const server = await require('../../packages/server').serve(product, directory, 0);
    console.log(server.url);
    process.once('SIGINT', async () => {
      await server.close();
      await service.close();
    });
  }
}

main().catch(error => { console.error(error); process.exit(1); });
