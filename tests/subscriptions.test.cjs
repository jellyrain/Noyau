const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { openProduct } = require('../src/packages/core');
const { createTasksModule } = require('../src/packages/tasks');
const { createPushModule } = require('../src/packages/push');
const { updates, reminder } = require('./fixtures/reliable-push-save.cjs');
const { readWriteProduct } = require('./fixtures/management-product.cjs');
const { createThemeModule } = require('../src/packages/theme');
const { serve } = require('../src/packages/server');
const { chromium } = require('playwright-core');
const { setTimeout: delay } = require('node:timers/promises');

const post = (input = null) => ({
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
});

async function directory(t, close) {
  const root = await mkdtemp(join(tmpdir(), 'noyau-subscriptions-'));
  t.after(async () => {
    await close();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  return root;
}

async function fixture(t, modules, managementAccess) {
  let session;
  const root = await directory(t, () => session?.close());
  session = openProduct({ page: readWriteProduct().page, modules, managementAccess }, root);
  session.startBackground();
  return (path, init, entry) => session.handle(new Request('http://product/api/modules/' + path, init), entry);
}

test('任务列表首次订阅读取当前状态，完成时读到与访客查询一致的结果', { timeout: 5000 }, async t => {
  const ready = Promise.withResolvers();
  const tasks = createTasksModule([{
    name: '检查更新',
    trigger(submit) { ready.resolve(submit); },
    run() {},
  }]);
  const request = await fixture(t, [tasks]);
  const first = await request('tasks/list');
  assert.equal(first.status, 200);
  let snapshot = await first.json();
  assert.deepEqual(snapshot.data, []);
  const id = await (await ready.promise)();
  while (snapshot.data[0]?.status !== 'completed') {
    const response = await request('tasks/list?since=' + snapshot.revision, { signal: t.signal });
    snapshot = await response.json();
  }
  assert.deepEqual(snapshot.data, [{ id, name: '检查更新', status: 'completed' }]);
  const result = await request('tasks/list', post());
  assert.deepEqual((await result.json()).data, snapshot.data);
});

test('按任务标识订阅进度和查询详情同权，列表访客不能冒充本机入口', { timeout: 5000 }, async t => {
  const running = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const tasks = createTasksModule([{
    name: '检查更新',
    trigger(submit) { void submit(); },
    run({ id, report, signal }) {
      running.resolve({ id, report });
      signal.addEventListener('abort', finish.resolve, { once: true });
      return finish.promise;
    },
  }]);
  const request = await fixture(t, [tasks], { tasks: { detail: 'local' } });
  const { id, report } = await running.promise;
  const path = 'tasks/detail?input=' + encodeURIComponent(JSON.stringify({ id }));
  const first = await request(path, {}, 'local');
  assert.equal(first.status, 200);
  const { data, revision } = await first.json();
  assert.equal(data.attempts[0].progress, null);
  const since = path + '&since=' + revision;
  assert.equal((await request(since + '&access=local', { headers: { 'noyau-access': 'local' } })).status, 403);
  assert.equal((await request('tasks/detail', post({ id }))).status, 403);
  assert.equal((await request('tasks/detail?input=broken', {}, 'local')).status, 400);
  const waiting = request(since, { signal: t.signal }, 'local');
  await report({ stage: '已检查', count: 20 });
  const snapshot = (await (await waiting).json()).data;
  assert.deepEqual(snapshot.attempts[0].progress, { stage: '已检查', count: 20 });
  const result = await request('tasks/detail', post({ id }), 'local');
  assert.deepEqual((await result.json()).data, snapshot);
  finish.resolve();
});

test('按目标订阅推送列表可直接看到待发消息被拒收，不必授权逐次投递详情', { timeout: 5000 }, async t => {
  const ready = Promise.withResolvers();
  const push = createPushModule([{
    id: 'inbox',
    availability(signal) {
      signal.addEventListener('abort', () => ready.resolve({ available: false, reason: '退出' }), { once: true });
      return ready.promise;
    },
    send() { return { status: 'failed', reason: '目标拒收' }; },
  }], { reliable: true });
  const request = await fixture(t, [updates, push]);
  const draft = { episode: 6, reminders: [reminder, { ...reminder, target: '另一组' }] };
  const [message] = (await (await request('updates/save', post(draft))).json()).data;
  const filter = { target: '值班组' };
  const path = 'push/list?input=' + encodeURIComponent(JSON.stringify(filter));
  const response = await request(path);
  assert.equal(response.status, 200);
  let snapshot = await response.json();
  assert.deepEqual(snapshot.data, [message]);
  assert.equal(snapshot.data[0].result.status, 'pending');
  ready.resolve({ available: true });
  while (snapshot.data[0].result.status !== 'failed') {
    const next = await request(path + '&since=' + snapshot.revision, { signal: t.signal });
    snapshot = await next.json();
  }
  assert.deepEqual(snapshot.data[0].result, { status: 'failed', reason: '目标拒收' });
  assert.deepEqual((await (await request('push/list', post(filter))).json()).data, snapshot.data);
  assert.equal((await request('push/detail', post({ id: message.id }))).status, 403);
  assert.equal((await request('push/detail?input=' + encodeURIComponent(JSON.stringify({ id: message.id })))).status, 403);
});

test('通用客户端可订阅原有主题查询，停止时结束等待，未获授权时报告拒绝原因', { timeout: 5000 }, async t => {
  const { watchOperation, callOperation, OperationError } = await import('../src/packages/extension-contract/dist/client.mjs');
  const theme = createThemeModule({ themes: ['浅色', '深色'], defaultTheme: '浅色' });
  const request = await fixture(t, [theme, createTasksModule([])]);
  t.mock.method(globalThis, 'fetch', (path, init) => request(path.slice('/api/modules/'.length), init));
  const controller = new AbortController();
  const changes = watchOperation('theme', 'current', controller.signal);
  assert.equal((await changes.next()).value, '浅色');
  const changed = changes.next();
  await callOperation('theme', 'select', '深色');
  assert.equal((await changed).value, '深色');
  const stopped = changes.next();
  controller.abort();
  assert.equal((await stopped).done, true);
  const denied = watchOperation('tasks', 'detail', t.signal, { id: '未知' });
  await assert.rejects(denied.next(), error => error instanceof OperationError && error.status === 403 && error.rejected);
  await assert.rejects(watchOperation('theme', 'current', t.signal, '新值').next(), { status: 400 });
});

test('重新订阅时，已停止的旧订阅即使迟到也不能覆盖新推送结果', { timeout: 5000 }, async t => {
  const { watchOperation } = await import('../src/packages/extension-contract/dist/client.mjs');
  const request = await fixture(t, [createPushModule([{
    id: 'inbox',
    availability() { return { available: true }; },
    send() { return { status: 'accepted', receipt: '已受理' }; },
  }])]);
  const pending = Promise.withResolvers();
  const release = Promise.withResolvers();
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    const response = await request(path.slice('/api/modules/'.length), init);
    if (!(await response.clone().json()).data.length) {
      pending.resolve();
      await release.promise;
    }
    return response;
  });
  const controller = new AbortController();
  const stale = watchOperation('push', 'list', controller.signal).next();
  await pending.promise;
  controller.abort();
  const sent = await request('push/send', post({ channel: 'inbox', target: '值班组', message: '第7集已更新' }));
  const fresh = watchOperation('push', 'list', t.signal);
  assert.deepEqual((await fresh.next()).value, [(await sent.json()).data]);
  release.resolve();
  assert.equal((await stale).done, true);
});

for (const retry of ['自动', '手动']) {
  test('同一产品页自动刷新任务和推送，重连后读到离线期间完成的任务和' + retry + '重试后的回执',
    { timeout: 30000 }, t => reconnect(t, retry));
}

async function reconnect(t, retry) {
  const { build } = await import('vite');
  let server, browser;
  const running = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const root = await directory(t, async () => {
    finish.resolve();
    await browser?.close();
    await server?.close();
  });
  const page = join(root, 'page');
  await build({
    configFile: false, logLevel: 'error', root: join(__dirname, 'fixtures/subscriptions'),
    build: { outDir: page, commonjsOptions: { include: /extension-contract/ } },
  });
  const tasks = createTasksModule([{
    name: '检查更新',
    trigger(submit) { void submit(); },
    async run(context) {
      await context.report({ stage: '开始' });
      running.resolve(context);
      await finish.promise;
    },
  }]);
  const received = [];
  const push = createPushModule([{
    id: 'inbox',
    availability() { return { available: true }; },
    send(message, signal, id) {
      received.push({ message, id });
      if (received.length === 2) return { status: 'failed', reason: '稍后再试', retryable: retry === '自动' };
      return { status: 'accepted', receipt: '已受理' };
    },
  }], { reliable: true });
  server = await serve({
    page, modules: [updates, tasks, push],
    managementAccess: { tasks: { detail: 'local' }, push: { detail: 'local', retry: 'local' } },
  }, join(root, 'data'), 0);
  async function query(path, input) {
    const response = await fetch(server.url + '/api/modules/' + path, post(input));
    assert.equal(response.status, 200);
    return (await response.json()).data;
  }
  const { id, report, call } = await running.promise;
  browser = await chromium.launch({ channel: 'chrome', args: ['--no-proxy-server'] });
  const tab = await browser.newPage();
  tab.setDefaultTimeout(5000);
  await tab.goto(server.url + '/?id=' + encodeURIComponent(id));
  const view = key => tab.locator('#' + key);
  const shows = (key, text) => view(key).filter({ hasText: text }).waitFor();
  await shows('tasks', 'running');
  await shows('detail', '开始');
  await shows('push', '[]');
  await report({ stage: '已检查', count: 10 });
  const [first] = await call('updates', 'save', { episode: 6, reminders: [reminder] });
  await shows('detail', '"count":10');
  await shows('push', 'accepted');

  await tab.context().setOffline(true);
  await tab.waitForFunction(() => !navigator.onLine);
  await report({ stage: '已检查', count: 20 });
  await report({ stage: '已检查', count: 30 });
  const [message] = await call('updates', 'save', {
    episode: 7, reminders: [{ ...reminder, message: '第7集已更新', dedupKey: 'series-7' }],
  });
  finish.resolve();
  let history;
  do {
    await delay(20, undefined, { signal: t.signal });
    history = await query('push/detail', { id: message.id });
    if (retry === '手动' && history.record.result.status === 'failed') {
      const result = await query('push/retry', { id: message.id, attempts: history.record.attempts });
      assert.equal(result.retried, true);
      assert.equal(result.record.result.status, 'accepted');
    }
  } while (history.record.result.status !== 'accepted');
  assert.deepEqual(history.attempts.map(item => item.result.status), ['failed', 'accepted']);
  assert.deepEqual(received.map(item => item.id), [first.id, message.id, message.id]);
  assert.deepEqual(received[1].message, { target: '值班组', message: '第7集已更新' });
  assert.deepEqual(received[2].message, received[1].message);
  assert.match(await view('detail').textContent(), /"count":10/);
  assert.equal(JSON.parse(await view('push').textContent()).length, 1);

  await tab.context().setOffline(false);
  await shows('tasks', 'completed');
  await shows('detail', 'completed');
  await shows('push', '"attempts":2');
  for (const [key, path, input] of [['tasks', 'tasks/list'], ['detail', 'tasks/detail', { id }], ['push', 'push/list']]) {
    assert.deepEqual(JSON.parse(await view(key).textContent()), await query(path, input));
  }
  const detail = JSON.parse(await view('detail').textContent());
  assert.deepEqual(detail.attempts.at(-1).progress, { stage: '已检查', count: 30 });
  t.diagnostic(JSON.stringify({ retry, detail, history, received }));
  await tab.getByRole('button', { name: '停止订阅' }).click();
  await query('push/send', { channel: 'inbox', target: '值班组', message: '即时发送' });
  assert.equal(JSON.parse(await view('push').textContent()).length, 2);
  await tab.reload();
  await shows('push', '"attempts":2');
  assert.deepEqual(JSON.parse(await view('push').textContent()), await query('push/list'));
}

test('已验证的局域网访客可直接订阅两种列表，不能订阅或查询仅供本机查看的详情', { timeout: 15000 }, async t => {
  let server;
  const root = await directory(t, () => server?.close());
  server = await serve({
    page: readWriteProduct().page, modules: [createTasksModule([]), createPushModule([], { reliable: true })],
    managementAccess: { tasks: { detail: 'local' }, push: { detail: 'local' } },
  }, root, 0);
  assert.equal((await fetch(server.url + '/api/server/access', post({ lan: true }))).status, 200);
  const urls = await (await fetch(server.url + '/api/server/urls')).json();
  const lan = urls.find(address => /^http:\/\/\d/.test(address)) ?? urls[0] ?? server.url.replace('127.0.0.1', '127.0.0.2');
  const { key } = await (await fetch(server.url + '/api/server/key', post({}))).json();
  const verified = await fetch(lan + '/api/server/verify', post({ key }));
  assert.equal(verified.status, 200);
  const headers = { cookie: verified.headers.get('set-cookie').split(';')[0], 'noyau-access': 'local' };
  for (const module of ['tasks', 'push']) {
    const path = lan + '/api/modules/' + module;
    assert.equal((await fetch(path + '/list')).status, 403);
    const list = await fetch(path + '/list', { headers });
    assert.deepEqual((await list.json()).data, []);
    const detail = path + '/detail?access=local&input=' + encodeURIComponent(JSON.stringify({ id: '任意标识' }));
    assert.equal((await fetch(detail, { headers })).status, 403);
    const init = post({ id: '任意标识' });
    assert.equal((await fetch(detail, { ...init, headers: { ...init.headers, ...headers } })).status, 403);
  }
});
