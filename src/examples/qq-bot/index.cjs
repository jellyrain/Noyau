const { join } = require('node:path');
const { createInterface } = require('node:readline');
const { createQQProduct, simulateQQ } = require('./product.cjs');

async function main() {
  const service = await simulateQQ((target, message) => console.log('本机模拟收件', target, message));
  const product = createQQProduct(service.url);
  const chat = createInterface({ input: process.stdin, terminal: false });
  chat.on('line', line => {
    console.log(product.simulateChat(line) ? '已收到绑定码，请回到页面核对目标' : '请检查会话和绑定码，或重新获取');
  });
  const directory = join(__dirname, '../../../dist/qq-bot');
  if (process.versions.electron) {
    const { app } = require('electron');
    app.once('will-quit', () => { chat.close(); service.close(); });
    await require('../../packages/desktop').runDesktop(product, directory);
  } else {
    const server = await require('../../packages/server').serve(product, directory, 0);
    console.log(server.url);
    process.once('SIGINT', async () => {
      chat.close();
      await server.close();
      await service.close();
    });
  }
}

main().catch(error => { console.error(error); process.exit(1); });
