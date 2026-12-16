const { app, dialog, Menu, nativeImage } = require('electron');
const { execFile } = require('node:child_process');
const { once } = require('node:events');
const { promisify } = require('node:util');
const { setTimeout: delay } = require('node:timers/promises');
const { appendFileSync, existsSync } = require('node:fs');
const { join } = require('node:path');
const { createUpdatesModule, manifestSource } = require('@rain-noyau/updates');
const { createTasksModule } = require('@rain-noyau/tasks');
const { createPushModule, registerPush } = require('@rain-noyau/push');
const { version } = require('./package.json');
const notes = version === '1.0.0' ? require('./product.cjs') : require('./notes-v2.cjs');

module.exports = (directory, desktop) => {
  const product = notes(directory, desktop);
  const mode = app.commandLine.getSwitchValue('mode');
  const updates = createUpdatesModule({
    product: 'notes', version, format: desktop.format, install: desktop.update,
    directory: app.getPath('downloads'), source: manifestSource(app.commandLine.getSwitchValue('source')),
  });
  product.modules.push(updates);
  const file = app.commandLine.getSwitchValue('result');
  const restarting = existsSync(file);
  const record = result => appendFileSync(file, JSON.stringify(result) + '\n');
  const ready = Promise.withResolvers();
  const writing = Promise.withResolvers();
  const release = Promise.withResolvers();
  const delivered = Promise.withResolvers();
  let tray;
  if (mode === 'onExit') {
    product.tray = {
      icon: nativeImage.createFromBitmap(Buffer.alloc(16 * 16 * 4, 255), { width: 16, height: 16 }),
      menu({ quit }) {
        tray = Menu.buildFromTemplate([{ id: 'quit', label: '退出', click: quit }]);
        return tray;
      },
    };
    product.modules.push(
      createTasksModule([{
        name: 'check', trigger: submit => ready.resolve(submit),
        run({ id, signal, call }) {
          signal.addEventListener('abort', release.resolve, { once: true });
          return call('feed', 'save', id);
        },
      }]),
      { id: 'feed', operations: {
        async save(id, use) {
          writing.resolve();
          await release.promise;
          registerPush(use, { channel: 'local', target: 'team', dedupKey: id, message: id });
        },
      } },
      createPushModule([{
        id: 'local', availability: () => ({ available: true }),
        send({ message }) {
          record({ delivered: message, version });
          delivered.resolve();
          return { status: 'accepted', receipt: message };
        },
      }], { reliable: true }),
    );
  }
  if (!desktop.update) return product;
  if (mode !== 'forbidden') {
    product.managementAccess = { updates: { check: 'local', status: 'local', download: 'local', install: 'local' } };
  }
  dialog.showMessageBox = async ({ message }) => { record({ message }); return { response: 0 }; };
  let post;
  const confirm = product.upgrade.confirm;
  product.upgrade.confirm = async (actual, previous) => {
    const blocked = await post('notes/save', { target: null, changes: { title: '过早写入' } });
    record({ previous: previous[0].body, actual: actual[0].body, blocked: blocked.status });
    if (mode === 'interrupt') process.kill(process.pid, 'SIGKILL');
    return mode !== 'reject' && confirm(actual, previous);
  };
  app.once('browser-window-created', (_, window) => {
    post = (path, input = null) => window.webContents.executeJavaScript(`
      fetch('/api/modules/' + ${JSON.stringify(path)}, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(input))},
      }).then(async response => response.ok ? (await response.json()).data : { status: response.status })
    `);
    window.webContents.once('did-finish-load', async () => {
      try {
        if (version === '2.0.0' && (mode === 'reject' || mode === 'interrupt')) return;
        if (mode === 'forbidden') record(await post('updates/install', { when: 'now' }));
        else if (version === '1.0.0' && !restarting) {
          if (!(await post('notes/get', {})).length) {
            await post('notes/save', { target: null, changes: { title: '原笔记', body: '原文' } });
          }
          await post('updates/check');
          let download = await post('updates/download');
          while (download.status === 'downloading') {
            await delay(20);
            download = await post('updates/status');
          }
          if (download.status !== 'ready') throw new Error(JSON.stringify(download));
          if (mode === 'damaged') {
            record(await post('updates/install', { when: 'now', folder: directory, item: {} }));
            const { folder, item } = updates.downloaded();
            appendFileSync(join(folder, item.file), '损坏');
            record(await post('updates/install', { when: 'now' }));
            const [{ title, body }] = await post('notes/get', {});
            record({ version, title, body });
            return app.quit();
          }
          let quitting = false;
          app.once('before-quit', () => { quitting = true; });
          const result = await post('updates/install', { when: mode === 'onExit' ? mode : 'now' }).catch(error => {
            if (!quitting) throw error;
          });
          if (quitting || result.when === 'now') return;
          if (result.when === 'onExit') {
            record(result);
            window.close();
            const submit = await ready.promise;
            const task = await submit();
            await writing.promise;
            record({ version, visible: window.isVisible(), task });
            tray.getMenuItemById('quit').click();
            return;
          }
          record(result);
        } else {
          while ((await post('updates/status')).status === 503) await delay(10);
          const [{ $ref, title, body }] = await post('notes/get', {});
          if (mode === 'onExit') {
            await delivered.promise;
            const [task] = await post('tasks/list');
            const [delivery] = await post('push/list');
            record({ version, title, body, task, receipt: delivery.result.receipt });
            await window.webContents.executeJavaScript("window.draft = '升级后的草稿'");
            const hiding = once(window, 'hide');
            window.close();
            await hiding;
            const hidden = !window.isVisible();
            const shown = once(window, 'show', { signal: AbortSignal.timeout(15000) });
            const args = process.platform === 'win32' ? [] : ['--no-sandbox'];
            await Promise.all([shown, promisify(execFile)(app.commandLine.getSwitchValue('entry'), args, {
              timeout: 15000, windowsHide: true,
            })]);
            const draft = await window.webContents.executeJavaScript('window.draft');
            record({ hidden, restored: window.isVisible(), draft });
          } else record({ version, title, body });
          if (mode === 'now' && version === '2.0.0') {
            await post('notes/save', { target: { $ref }, changes: { title: '升级后保存' } });
            process.kill(process.pid, 'SIGKILL');
          }
        }
        app.quit();
      } catch (error) {
        record({ error: String(error) });
        app.exit(1);
      }
    });
  });
  return product;
};
