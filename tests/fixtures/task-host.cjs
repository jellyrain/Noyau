const { setTimeout: delay } = require('node:timers/promises');

exports.waitForSettledTasks = async function (read) {
  let records = await read('tasks');
  while (records.some(({ status }) => status === 'running' || status === 'pending')) {
    await delay(5);
    records = await read('tasks');
  }
  return records;
};

exports.openTaskHost = async function (product, directory) {
  const request = { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'null' };
  if (process.versions.electron) {
    const { app } = require('electron');
    const window = await require('../../src/packages/desktop').runDesktop(product, directory);
    return {
      read: id => window.webContents.executeJavaScript(
        `fetch('/api/modules/${id}/list', ${JSON.stringify(request)}).then(r => r.json()).then(r => r.data)`),
      close: () => app.quit(),
    };
  }
  const server = await require('../../src/packages/server').serve(product, directory, 0);
  return {
    read: async id => (await (await fetch(server.url + '/api/modules/' + id + '/list', request)).json()).data,
    close: server.close,
  };
};
