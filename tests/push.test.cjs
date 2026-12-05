const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { serve } = require('../src/packages/server');
const { createPushModule } = require('../src/packages/push');
const { electron, runHostFixture } = require('./fixtures/run-host.cjs');

const page = join(__dirname, '../src/examples/notes/dist/ui/vue');

async function open(t, channel) {
  const directory = await mkdtemp(join(tmpdir(), 'noyau-push-'));
  let server;
  t.after(async () => {
    await server?.close();
    await rm(directory, { recursive: true, force: true });
  });
  server = await serve({ page, modules: [createPushModule([channel])] }, directory, 0);
  return async (operation, input = null) => {
    const response = await fetch(server.url + '/api/modules/push/' + operation, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
    });
    assert.equal(response.status, 200);
    return (await response.json()).data;
  };
}

test('产品选择自写渠道、目标和消息，按渠道回执查询已接受的发送', async t => {
  const events = [];
  const call = await open(t, {
    id: 'inbox',
    availability() { events.push('检查'); return { available: true }; },
    send(input) { events.push(input); return { status: 'accepted', receipt: 'msg-42' }; },
  });
  const target = { group: '编辑组' };
  const message = '导出完成';
  assert.deepEqual(events, []);
  const record = await call('send', { channel: 'inbox', target, message });
  assert.deepEqual(events, ['检查', { target, message }]);
  assert.ok(record.id);
  assert.deepEqual(record, { id: record.id, channel: 'inbox', target, result: { status: 'accepted', receipt: 'msg-42' } });
  assert.deepEqual(await call('list'), [record]);
});

test('本端不可用时保留原因，将是否改用其他渠道交给产品', async t => {
  let attempts = 0;
  const call = await open(t, {
    id: 'inbox',
    availability() { return { available: false, reason: '本端未配置收件箱' }; },
    send() { attempts++; return { status: 'accepted', receipt: 'unexpected' }; },
  });
  const record = await call('send', { channel: 'inbox', target: '小组', message: '导出完成' });
  assert.equal(attempts, 0);
  assert.deepEqual(record.result, { status: 'unavailable', reason: '本端未配置收件箱' });
  assert.deepEqual(await call('list'), [record]);
});

test('按 webhook 约定记录 HTTP 204、明确拒绝和请求发出后断线', async t => {
  const requests = [];
  const service = createServer((req, res) => {
    requests.push(req.url);
    if (req.url === '/accept') res.writeHead(204).end();
    else if (req.url === '/reject') {
      res.writeHead(403).end('渠道拒绝了凭据');
    } else req.socket.destroy();
  });
  await new Promise(resolve => service.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => service.close(resolve)));
  const call = await open(t, {
    id: 'inbox',
    availability: () => ({ available: true }),
    async send({ target, message }) {
      const response = await fetch('http://127.0.0.1:' + service.address().port + '/' + target, {
        method: 'POST', body: message,
      });
      if (response.status === 204) return { status: 'accepted', receipt: 'HTTP 204' };
      return { status: 'failed', reason: await response.text() };
    },
  });
  const accepted = await call('send', { channel: 'inbox', target: 'accept', message: '导出完成' });
  const rejected = await call('send', { channel: 'inbox', target: 'reject', message: '导出完成' });
  const disconnected = await call('send', { channel: 'inbox', target: 'disconnect', message: '导出完成' });
  assert.deepEqual(accepted.result, { status: 'accepted', receipt: 'HTTP 204' });
  assert.deepEqual(rejected.result, { status: 'failed', reason: '渠道拒绝了凭据' });
  assert.equal(disconnected.result.status, 'unconfirmed');
  assert.deepEqual(requests, ['/accept', '/reject', '/disconnect']);
  assert.deepEqual(new Set(await call('list')), new Set([accepted, rejected, disconnected]));
});

test('桌面与 Server 双向接管，在途强退后保留已完成的业务和各次发送结果', { timeout: 90000 }, async t => {
  for (const [owner, next] of [[process.execPath, electron], [electron, process.execPath]]) {
    const directory = await mkdtemp(join(tmpdir(), 'noyau-push-handoff-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const open = (host, phase) => runHostFixture(host, 'push-handoff.cjs', [directory, page, phase], phase === 'send');
    assert.deepEqual((await open(owner, 'send')).attempts, ['同事', '群组', '收件箱', '在途']);
    const after = await open(next, 'inspect');
    assert.deepEqual(after.archives, ['笔记.zip']);
    assert.deepEqual(after.runs.map(task => task.status), ['unconfirmed']);
    assert.deepEqual(after.checks, []);
    assert.deepEqual(after.attempts, []);
    assert.equal(after.records.length, 5);
    const results = new Map(after.records.map(({ channel, target, result }) => {
      assert.equal(channel, target === '值班组' ? 'offline' : 'team');
      return [target, result];
    }));
    assert.deepEqual(results.get('同事'), { status: 'accepted', receipt: '42' });
    assert.deepEqual(results.get('群组'), { status: 'failed', reason: '无权发送' });
    assert.deepEqual(results.get('值班组'), { status: 'unavailable', reason: '本端未配置' });
    assert.deepEqual(results.get('收件箱'), { status: 'unconfirmed', reason: '连接中断' });
    assert.equal(results.get('在途').status, 'unconfirmed');
  }
});

test('渠道等待回执期间可查询同一次发送，缺少确认凭证时仍待确认', { timeout: 5000 }, async t => {
  const received = Promise.withResolvers();
  const reply = Promise.withResolvers();
  t.signal.addEventListener('abort', () => reply.resolve(), { once: true });
  const call = await open(t, {
    id: 'inbox',
    availability: () => ({ available: true }),
    send() { received.resolve(); return reply.promise; },
  });
  const sending = call('send', { channel: 'inbox', target: '小组', message: '导出完成' });
  try {
    await received.promise;
    const [pending] = await call('list');
    assert.equal(pending.result.status, 'unconfirmed');
    reply.resolve({ status: 'accepted', receipt: '' });
    const saved = await sending;
    assert.equal(saved.id, pending.id);
    assert.equal(saved.result.status, 'unconfirmed');
    assert.deepEqual(await call('list'), [saved]);
  } finally { reply.resolve(); }
});
