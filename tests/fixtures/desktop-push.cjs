const assert = require('node:assert/strict');
const { once } = require('node:events');
const { join } = require('node:path');
const { app, BrowserWindow, Notification } = require('electron');
const { runDesktop } = require('../../src/packages/desktop');
const { createProduct } = require('../../src/examples/desktop-push/product.cjs');
const { request } = require('./task-host.cjs');

async function checkPage() {
  const form = document.querySelector('fieldset');
  const select = id => document.getElementById(id);
  async function ready() {
    while (form.disabled) await new Promise(resolve => setTimeout(resolve, 10));
  }
  async function click(id) {
    select(id).click();
    await ready();
    return select('result').textContent;
  }
  await ready();
  const before = select('state').textContent;
  await click('disable');
  const disabled = select('state').textContent;
  await click('enable');
  const available = await click('probe');
  const history = await click('history');
  select('message').value = '切回后手动发送';
  const sent = await click('hide');
  return { before, disabled, available, history, sent };
}

async function main() {
  const [directory, mode] = process.argv.slice(-2);
  app.setPath('userData', join(directory, '..'));
  const shown = [];
  const received = [];
  Notification.isSupported = () => true;
  Notification.prototype.show = function () {
    if (this.body === '异常') throw new Error('系统拒绝');
    if (this.body === '失败') return setImmediate(() => this.emit('failed', {}, '系统拒绝'));
    if (this.body === '未知') return;
    shown.push(this);
    setImmediate(() => this.emit('show'));
  };
  const inbox = {
    id: 'inbox', availability: () => ({ available: true }),
    send({ message }) {
      received.push(message);
      return { status: 'accepted', receipt: '1' };
    },
  };
  const product = mode === 'failed' ? createProduct([inbox]) : createProduct();
  if (mode === 'failed') product.modules.push(require('./reliable-push-save.cjs').updates);
  const window = await runDesktop(product, directory);
  const call = (...args) => window.webContents.executeJavaScript(
    `(${request})(${JSON.stringify(args)})`
  );
  const push = (...args) => call('push', ...args);
  const channel = 'desktop';
  if (mode === 'page') {
    const read = await window.webContents.executeJavaScript(`(${checkPage})()`);
    assert.equal(window.isVisible(), false);
    shown[0].emit('close', { reason: 'timedOut' });
    const visible = once(window, 'show');
    shown[0].emit('click');
    await visible;
    console.log(JSON.stringify({ ...read, messages: shown.map(({ body }) => body) }));
    app.quit();
    return;
  }
  await push('configure', { channel, target: 'local' });
  await push('setEnabled', { channel, enabled: true });
  assert.deepEqual(await push('testConnection', { channel }), { available: true });
  if (mode === 'failed') {
    const send = message => push('testSend', { channel, message });
    await push('configure', { channel: 'inbox', target: '值班组' });
    await push('setEnabled', { channel: 'inbox', enabled: true });
    await call('updates', 'save', { episode: 6, reminders: [] });
    assert.equal((await send('异常')).result.status, 'failed');
    assert.equal((await send('失败')).result.status, 'failed');
    assert.equal((await send('未知')).result.status, 'unconfirmed');
    Notification.isSupported = () => false;
    const unsupported = await send('不支持');
    assert.equal(unsupported.result.status, 'unavailable');
    assert.match(unsupported.result.reason, /不支持/);
    await push('setEnabled', { channel, enabled: false });
    await push('testSend', { channel: 'inbox', message: '第 6 集已更新' });
    const history = await push('list', { channel });
    const { progress } = await call('updates', 'read');
    console.log(JSON.stringify({ received, progress, history }));
    app.quit();
    return;
  }
  const other = new BrowserWindow({ show: false });
  await window.webContents.executeJavaScript('document.title = "未保存的笔记"');
  const hidden = once(window, 'hide');
  window.close();
  await hidden;
  assert.equal(window.isVisible(), false);
  const first = await push('testSend', { channel, message: '关闭这条' });
  assert.equal(first.result.status, 'accepted');
  shown[0].emit('close', { reason: 'userCanceled' });
  assert.equal(window.isVisible(), false);
  const second = await push('send', { channel, target: 'local', message: '打开这条' });
  assert.equal(second.result.status, 'accepted');
  const visible = once(window, 'show');
  shown[1].emit('click');
  await visible;
  assert.equal(window.isVisible(), true);
  assert.equal(other.isVisible(), false);
  assert.equal(BrowserWindow.getAllWindows().length, 2);
  assert.equal(await window.webContents.executeJavaScript('document.title'), '未保存的笔记');
  const messages = shown.map(({ title, body }) => [title, body]);
  const history = await push('list', { channel });
  console.log(JSON.stringify({ messages, history }));
  app.quit();
}

main().catch(error => { console.error(error); app.exit(1); });
