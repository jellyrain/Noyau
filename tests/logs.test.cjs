const assert = require('node:assert/strict');
const { appendFile, link, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } = require('node:fs/promises');
const { createRequire } = require('node:module');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { openProduct } = require('../src/packages/core');
const { serve } = require('../src/packages/server');
const { createCredentialsModule } = require('../src/packages/credentials');
const { createPushModule } = require('../src/packages/push');
const { reminder, updates } = require('./fixtures/reliable-push-save.cjs');
const fromHost = createRequire(require.resolve('../src/packages/server/package.json'));
const { createLogsModule } = fromHost('@rain-noyau/core/logs');

async function directory(t) {
  const root = await mkdtemp(join(tmpdir(), 'noyau-logs-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  return root;
}

function product(directory, options, ...modules) {
  return {
    page: join(__dirname, 'fixtures', 'management-page'),
    modules: [createLogsModule({ directory, ...options }), ...modules],
    managementAccess: { logs: { list: 'local', write: 'local' } },
  };
}

function request(session, operation, input, entry = 'local') {
  return session.handle(new Request('noyau://product/api/modules/' + operation, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
  }), entry);
}

async function call(session, operation, input = null) {
  const response = await request(session, operation, input);
  assert.equal(response.status, 200);
  return (await response.json()).data;
}

test('两个模块同时记录本机日志，按模块、级别或两者组合查到带时间的事件', async t => {
  const root = await directory(t);
  const writers = [];
  function recorder(id, events) {
    const done = Promise.withResolvers();
    writers.push(done.promise);
    return {
      id, operations: {},
      async background({ call }) {
        try {
          for (const event of events) await call('logs', 'write', { module: id, ...event });
          done.resolve();
        } catch (error) { done.reject(error); }
      },
    };
  }
  const entry = product(join(root, 'local'), {},
    recorder('scan', [{ level: 'info', message: '开始检查' }, { level: 'warn', message: '检查超时' }]),
    recorder('inbox', [{ level: 'warn', message: '网络不可用' }]));
  const before = Date.now();
  const session = openProduct(entry, join(root, 'data'));
  try {
    session.startBackground();
    await Promise.all(writers);
  } finally { await session.close(); }
  const next = openProduct(entry, join(root, 'data'));
  try {
    const all = await call(next, 'logs/list');
    assert.equal(all.length, 3);
    assert.ok(all.every(row => row.time >= before && row.time <= Date.now()));
    const scan = await call(next, 'logs/list', { module: 'scan' });
    assert.deepEqual(scan.map(row => row.message), ['开始检查', '检查超时']);
    const warnings = await call(next, 'logs/list', { level: 'warn' });
    assert.deepEqual(warnings.map(row => row.module).sort(), ['inbox', 'scan']);
    assert.deepEqual(await call(next, 'logs/list', { level: 'warn', module: 'scan' }), [scan[1]]);
  } finally { await next.close(); }
});

test('无效级别、来源和额外字段会被拒绝，错误筛选不会意外查询全部日志', async t => {
  const root = await directory(t);
  const session = openProduct(product(join(root, 'local')), join(root, 'data'));
  try {
    const valid = { module: '@studio/scan', level: 'debug', message: '完成检查' };
    await call(session, 'logs/write', valid);
    for (const invalid of [null, [], {}, { ...valid, level: 'verbose' }, { ...valid, module: ' ' },
      { ...valid, module: '../data' }, { ...valid, message: [] }, { ...valid, message: '' }, { ...valid, password: 'sensitive' }]) {
      assert.equal((await request(session, 'logs/write', invalid)).status, 400);
    }
    for (const input of [0, [], { level: 'verbose' }, { module: false }, { time: 1 }]) {
      assert.equal((await request(session, 'logs/list', input)).status, 400);
    }
    assert.equal((await call(session, 'logs/list')).length, 1);
    assert.deepEqual(await call(session, 'logs/list', { level: 'error' }), []);
  } finally { await session.close(); }
});

test('本机日志按字节轮转，重开后继续写入，换机接管只沿用可靠推送历史', async t => {
  const root = await directory(t);
  const data = join(root, 'data');
  const local = join(root, 'local');
  const deliveries = [];
  function open(directory) {
    const push = createPushModule([{
      id: 'inbox',
      availability: () => ({ available: true }),
      send(input) {
        deliveries.push(input);
        return { status: 'accepted', receipt: '收件箱 42' };
      },
    }], { reliable: true });
    const entry = product(directory, { maxBytes: 160, maxFiles: 2 }, updates, push);
    entry.managementAccess.push = { detail: 'local' };
    return openProduct(entry, data);
  }
  const write = (session, message) => call(session, 'logs/write', { module: 'scan', level: 'info', message });
  const first = open(local);
  let detail;
  try {
    first.startBackground();
    const [{ id }] = await call(first, 'updates/save', { episode: 6, reminders: [reminder] });
    for (let i = 0; i < 200; i++) {
      detail = await call(first, 'push/detail', { id });
      if (detail.record.result.status === 'accepted') break;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.deepEqual(deliveries, [{ target: reminder.target, message: reminder.message }]);
    assert.deepEqual(detail.attempts.map(item => item.result), [{ status: 'accepted', receipt: '收件箱 42' }]);
    for (const message of ['第一轮检查已完成', '第二轮检查已完成', '第三轮检查已完成']) await write(first, message);
    assert.deepEqual((await call(first, 'logs/list')).map(row => row.message), ['第二轮检查已完成', '第三轮检查已完成']);
    const files = await readdir(local);
    assert.equal(files.length, 2);
    for (const name of files) assert.ok((await readFile(join(local, name))).length <= 160);
    assert.deepEqual(await call(first, 'push/detail', { id }), detail);
  } finally { await first.close(); }
  const next = open(local);
  try {
    await write(next, '第四轮检查已完成');
    assert.deepEqual((await call(next, 'logs/list', { module: 'scan' })).map(row => row.message),
      ['第三轮检查已完成', '第四轮检查已完成']);
  } finally { await next.close(); }
  const other = open(join(root, 'other'));
  try {
    assert.deepEqual(await call(other, 'logs/list'), []);
    assert.deepEqual(await call(other, 'push/detail', { id: detail.record.id }), detail);
  } finally { await other.close(); }
});

test('拒绝无效的轮转设置和超过单文件字节上限的事件，保留先前的日志', async t => {
  const root = await directory(t);
  const local = join(root, 'local');
  for (const invalid of [{ directory: ' ' }, { maxBytes: -1 }, { maxBytes: 1.2 }, { maxFiles: 0 }, { maxFiles: Infinity }]) {
    assert.throws(() => product(local, invalid), /日志/);
  }
  const session = openProduct(product(local, { maxBytes: 160, maxFiles: 1 }), join(root, 'data'));
  try {
    const event = { module: 'scan', level: 'info', message: '第一轮' };
    await call(session, 'logs/write', event);
    const rejected = await request(session, 'logs/write', { ...event, message: '新'.repeat(40) });
    assert.equal(rejected.status, 400);
    assert.match(await rejected.text(), /字节/);
    assert.deepEqual((await call(session, 'logs/list')).map(row => row.message), ['第一轮']);
  } finally { await session.close(); }
});

test('凭据出现在普通事件、异常和模拟渠道回显时，日志查询和轮转文件均无原文', async t => {
  const root = await directory(t);
  const local = join(root, 'local');
  let secret = 'original-key-value';
  const credentials = createCredentialsModule({ external: () => secret });
  const sent = [];
  const push = createPushModule([{
    id: 'bot', credentialRefs: ['bot-key'],
    availability: () => ({ available: true }),
    async send(input, signal, id, credential) {
      sent.push({ input, credential });
      const reason = '渠道拒绝 ' + credential.value;
      await call(session, 'logs/write', { module: 'bot', level: 'warn', message: reason });
      return { status: 'failed', reason };
    },
  }], { managed: true, credentials });
  const entry = product(local, {
    maxBytes: 160, maxFiles: 3,
    async sensitiveValues() {
      const current = await credentials.resolve('bot-key');
      return [current.value];
    },
  }, credentials, push);
  entry.managementAccess.push = { configure: 'local', setEnabled: 'local', send: 'local' };
  const session = openProduct(entry, join(root, 'data'));
  try {
    await call(session, 'logs/write', { module: 'scan', level: 'info', message: '使用 ' + secret });
    const error = new Error('校验失败 ' + secret);
    await call(session, 'logs/write', { module: 'scan', level: 'error', message: error.message });
    secret = 'replacement-key-value';
    await call(session, 'push/configure', { channel: 'bot', target: '群 A', credentialRef: 'bot-key' });
    await call(session, 'push/setEnabled', { channel: 'bot', enabled: true });
    const result = await call(session, 'push/send', { channel: 'bot', target: '群 A', message: '检查完成' });
    assert.equal(result.result.status, 'failed');
    assert.deepEqual(sent, [{ input: { target: '群 A', message: '检查完成' }, credential: { ref: 'bot-key', value: secret } }]);
    const rows = await call(session, 'logs/list');
    assert.deepEqual(rows.map(row => row.level), ['info', 'error', 'warn']);
    assert.doesNotMatch(JSON.stringify(rows), /original-key-value|replacement-key-value/);
    const files = await readdir(local);
    assert.equal(files.length, 3);
    for (const name of files) assert.doesNotMatch(await readFile(join(local, name), 'utf8'), /original-key-value|replacement-key-value/);
  } finally { await session.close(); }
});

test('未提供敏感值时也能隐藏常见凭据格式，普通诊断信息可读', async t => {
  const root = await directory(t);
  const local = join(root, 'local');
  const session = openProduct(product(local), join(root, 'data'));
  try {
    const messages = [
      'Authorization: Basic plaintext', 'Bearer plaintext', 'Cookie: sid=plaintext', '密码：plaintext',
      'https://name:plaintext@example.org', 'https://example.org?access_token=plaintext', 'X-API-Key: plaintext',
      '{"password":"plaintext"}', '{"clientSecret": "plaintext"}', 'token = plaintext', 'sessionId=plaintext',
      '检查完成，耗时 325 ms',
    ];
    for (const message of messages) await call(session, 'logs/write', { module: 'scan', level: 'info', message });
    const rows = await call(session, 'logs/list');
    assert.equal(rows.length, messages.length);
    assert.equal(rows.at(-1).message, '检查完成，耗时 325 ms');
    assert.doesNotMatch(JSON.stringify(rows), /plaintext/);
    for (const name of await readdir(local)) assert.doesNotMatch(await readFile(join(local, name), 'utf8'), /plaintext/);
  } finally { await session.close(); }
});

test('敏感值来源失效或来源模块夹带凭据时，拒绝写入且不回显原文', async t => {
  const root = await directory(t);
  const local = join(root, 'local');
  const event = { module: 'scan', level: 'error', message: '错误 private-key' };
  for (const sensitiveValues of [() => { throw new Error('private-key'); }, () => [undefined], () => ['private-key']]) {
    const session = openProduct(product(local, { sensitiveValues }), join(root, 'data'));
    try {
      const response = await request(session, 'logs/write', { ...event, module: 'scan-private-key' });
      assert.equal(response.status, 400);
      assert.doesNotMatch(await response.text(), /private-key/);
      assert.deepEqual(await call(session, 'logs/list'), []);
    } finally { await session.close(); }
  }
});

test('进程中断留下不完整的末行时，仍能查询完整事件和继续写入', async t => {
  const root = await directory(t);
  const local = join(root, 'local');
  const data = join(root, 'data');
  const first = openProduct(product(local), data);
  const event = { module: 'scan', level: 'info', message: '启动检查' };
  try {
    await call(first, 'logs/write', event);
  } finally { await first.close(); }
  const [name] = await readdir(local);
  await appendFile(join(local, name), '{"time":');
  const next = openProduct(product(local), data);
  try {
    assert.deepEqual((await call(next, 'logs/list')).map(row => row.message), ['启动检查']);
    await call(next, 'logs/write', { ...event, message: '重开检查' });
    assert.deepEqual((await call(next, 'logs/list')).map(row => row.message), ['启动检查', '重开检查']);
  } finally { await next.close(); }
});

test('只允许查看业务列表时不能直接读写日志，本机单独开放查询也不能写入', async t => {
  const root = await directory(t);
  const entry = product(join(root, 'local'), {}, createPushModule([]));
  delete entry.managementAccess;
  const event = { module: 'scan', level: 'warn', message: '请核对设置' };
  const done = Promise.withResolvers();
  entry.modules.push({
    id: 'scan', operations: {},
    async background({ call }) {
      try {
        await call('logs', 'write', event);
        done.resolve(await call('logs', 'list'));
      } catch (error) { done.reject(error); }
    },
  });
  const data = join(root, 'data');
  const first = openProduct(entry, data);
  try {
    first.startBackground();
    assert.deepEqual((await done.promise).map(row => row.message), ['请核对设置']);
    for (const viewer of ['local', 'guest']) {
      assert.equal((await request(first, 'push/list', null, viewer)).status, 200);
      assert.equal((await request(first, 'logs/list', { background: true }, viewer)).status, 403);
      assert.equal((await request(first, 'logs/write', event, viewer)).status, 403);
    }
  } finally { await first.close(); }
  const next = product(join(root, 'local'));
  next.managementAccess.logs = { list: 'local' };
  const server = await serve(next, data, 0);
  try {
    const post = (action, input) => fetch(server.url + '/api/modules/logs/' + action, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
    });
    assert.equal((await post('write', event)).status, 403);
    const result = await post('list', null);
    assert.equal(result.status, 200);
    assert.deepEqual((await result.json()).data.map(row => row.message), ['请核对设置']);
  } finally { await server.close(); }
});

test('日志文件被换成资料文件的硬链接时，拒绝读写且不会改动原资料', async t => {
  const root = await directory(t);
  const local = join(root, 'local');
  const data = join(root, 'data');
  const session = openProduct(product(local), data);
  try {
    const event = { module: 'scan', level: 'warn', message: '等待重试' };
    await call(session, 'logs/write', event);
    const [name] = await readdir(local);
    const file = join(local, name);
    const source = join(data, 'private.json');
    const secret = JSON.stringify({ message: '私人资料' }) + '\n';
    await writeFile(source, secret);
    await rm(file);
    await link(source, file);
    assert.equal((await request(session, 'logs/list', null)).status, 400);
    assert.equal((await request(session, 'logs/write', event)).status, 400);
    assert.equal(await readFile(source, 'utf8'), secret);
  } finally { await session.close(); }
});

test('资料目录、公开页面及其路径别名均不能用于读写本机日志', async t => {
  const root = await directory(t);
  const data = join(root, 'data');
  const page = join(root, 'page');
  const verificationPage = join(root, 'verification');
  const alias = join(root, 'alias');
  await mkdir(data);
  await symlink(data, alias, 'junction');
  for (const path of [page, verificationPage]) {
    await mkdir(path);
    await writeFile(join(path, 'index.html'), '<!doctype html>');
  }
  for (const path of [data, alias, page, verificationPage]) {
    const session = openProduct({ ...product(join(path, 'logs')), page, verificationPage }, data);
    try {
      const event = { module: 'scan', level: 'debug', message: '本机路径' };
      assert.equal((await request(session, 'logs/write', event)).status, 400);
      assert.equal((await request(session, 'logs/list', null)).status, 400);
      assert.ok(!(await readdir(path)).includes('logs'));
    } finally { await session.close(); }
  }
});
