const { createRequire } = require('node:module');
const { copyFileSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { createServer } = require('node:net');
const { once } = require('node:events');
const assert = require('node:assert/strict');

exports.packUpdate = function (example, output) {
  const load = createRequire(join(example, 'package.json'));
  const { packDesktop } = load('@rain-noyau/desktop/pack');
  const project = mkdtempSync(join(example, 'update-'));
  try {
    writeFileSync(join(project, 'package.json'), JSON.stringify({ ...load('./package.json'), version: '0.2.0' }));
    copyFileSync(join(example, 'product.cjs'), join(project, 'product.cjs'));
    copyFileSync(join(__dirname, 'notes-v2.cjs'), join(project, 'notes-v2.cjs'));
    return packDesktop({
      project, product: 'notes', entry: 'notes-v2.cjs', files: ['product.cjs'], output,
      upgrade: { directory: '.noyau/notes' },
    });
  } finally { rmSync(project, { recursive: true, force: true }); }
};

exports.inspectorPort = async function () {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
};

// 从验收进程附加到固定入口，在真实文件操作完成后强退，发布包中不包含故障开关。
exports.interruptAfter = async function (port, method, evidence) {
  const [{ webSocketDebuggerUrl }] = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  const socket = new WebSocket(webSocketDebuggerUrl);
  await once(socket, 'open');
  try {
    function interrupt(method, evidence) {
      const fs = process.getBuiltinModule('fs');
      const { basename, dirname } = process.getBuiltinModule('path');
      const original = fs[method];
      fs[method] = (...args) => {
        const result = original(...args);
        const path = args[method === 'renameSync' ? 1 : 0];
        if (basename(path) === 'previous') {
          fs.writeFileSync(evidence, dirname(path));
          process.kill(process.pid, 'SIGKILL');
        }
        return result;
      };
      return process.pid;
    }
    socket.send(JSON.stringify({
      id: 1, method: 'Runtime.evaluate', params: { expression: `(${interrupt})(${JSON.stringify(method)}, ${JSON.stringify(evidence)})` },
    }));
    const [event] = await once(socket, 'message');
    const { result } = JSON.parse(event.data);
    assert.equal(result.result.type, 'number', result.result.description);
  } finally { socket.close(); }
};
