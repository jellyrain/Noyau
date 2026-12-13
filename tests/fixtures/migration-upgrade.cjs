const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');

async function main() {
  const [directory, page, result] = process.argv.slice(-3);
  const product = { page, modules: [{ id: 'notes', observable: ['read'], operations: {
    read() { return fs.readFileSync(join(directory, '正文'), 'utf8'); },
  } }], migration: { version: 2, steps: {
    1(dir) { fs.writeFileSync(join(dir, '正文'), '新版正文'); },
  }, validate() {} } };
  const options = { retryMigration: result === '确认', async confirmUpgrade(host) {
    const request = { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'null' };
    const path = '/api/modules/notes/read';
    const reply = typeof host === 'string' ? await (await fetch(host + path, request)).json() :
      await host.webContents.executeJavaScript(`fetch('${path}', ${JSON.stringify(request)}).then(r => r.json())`);
    assert.equal(reply.data, '新版正文');
    if (result === '失败') throw new Error('新版启动失败');
  } };
  const start = async () => {
    if (process.versions.electron) {
      await require('../../src/packages/desktop').runDesktop(product, directory, options);
    } else {
      const server = await require('../../src/packages/server').serve(product, directory, 0, options);
      await server.close();
    }
  };
  if (result === '协议失败') {
    require('electron').protocol.handle = () => { throw new Error('协议注册失败'); };
    await assert.rejects(start(), /协议注册失败/);
  } else if (result === '失败') await assert.rejects(start(), /新版启动失败/);
  else await start();
  console.log(JSON.stringify({ body: fs.readFileSync(join(directory, '正文'), 'utf8') }));
  if (process.versions.electron) require('electron').app.quit();
}
main().catch(error => { console.error(error); process.exit(1); });
