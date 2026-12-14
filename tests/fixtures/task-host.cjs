const { setTimeout: delay } = require('node:timers/promises');

exports.waitForSettledTasks = async function (read, signal) {
  let records = await read('tasks');
  while (records.some(({ status }) => status === 'running' || status === 'pending')) {
    await delay(5, undefined, { signal });
    records = await read('tasks');
  }
  return records;
};

async function request([id, operation = 'list', input = null], url = '') {
  const response = await fetch(url + '/api/modules/' + id + '/' + operation, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
  });
  if (!response.ok) throw new Error(await response.text());
  return (await response.json()).data;
}
exports.request = request;

exports.openTaskHost = async function (product, directory) {
  let call, close;
  if (process.versions.electron) {
    const { app } = require('electron');
    const window = await require('../../src/packages/desktop').runDesktop(product, directory);
    call = (...args) => window.webContents.executeJavaScript(`(${request})(${JSON.stringify(args)})`);
    close = () => app.quit();
  } else {
    const server = await require('../../src/packages/server').serve(product, directory, 0);
    call = (...args) => request(args, server.url);
    close = server.close;
  }
  return { read: id => call(id, 'list'), call, close };
};
