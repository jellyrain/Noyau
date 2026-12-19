const assert = require('node:assert/strict');
const { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { openProduct } = require('../src/packages/core');
const { createPushModule, registerPush, pushHistoryFields } = require('../src/packages/push');
const { createTasksModule } = require('../src/packages/tasks');
const { createTransferModule } = require('../src/packages/transfer');
const { updates, reminder } = require('./fixtures/reliable-push-save.cjs');
const { electron, runHostFixture } = require('./fixtures/run-host.cjs');

function fixture(t, channel = {}) {
  const root = mkdtempSync(join(tmpdir(), 'noyau-reminder-'));
  const page = join(root, 'page');
  mkdirSync(page);
  writeFileSync(join(page, 'index.html'), '<!doctype html>');
  const directory = join(root, 'data');
  const contacts = [];
  const inbox = {
    id: 'inbox',
    availability() { contacts.push('检查收件箱'); return { available: true }; },
    send(message) { contacts.push(message); return { status: 'accepted', receipt: '42' }; },
    ...channel,
  };
  let session;
  t.after(async () => {
    await session?.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  function open({ modules, extra = [], override = {}, detail = 'local', retry = 'local' } = {}) {
    const push = createPushModule([{ ...inbox, ...override }, { ...inbox, id: 'other' }], { reliable: true });
    session = openProduct({
      page, modules: modules ?? [updates, push, ...extra],
      managementAccess: modules ? undefined : {
        push: { clearHistory: 'local', sourceTask: 'local', ...detail && { detail }, ...retry && { retry } },
        ...(extra.some(module => module.id === 'transfer') && { transfer: { import: 'local' } }),
      },
    }, directory);
    return session;
  }
  function post(path, input = null, entry = 'local') {
    return session.handle(new Request('http://product/api/modules/' + path, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
    }), entry);
  }
  async function call(path, input) {
    const response = await post(path, input);
    assert.equal(response.status, 200);
    return (await response.json()).data;
  }
  async function waitFor(target, status, reason) {
    for (let attempt = 0; attempt < 200; attempt++) {
      const records = await call('push/list');
      const record = records.find(item => item.target === target && item.result.status === status &&
        (reason === undefined || item.result.reason === reason));
      if (record) return record;
      await new Promise(resolve => setTimeout(resolve, 15));
    }
    assert.fail(target + ' 未达到 ' + status + '，当前记录 ' + JSON.stringify(await call('push/list')));
  }
  return { open, contacts, post, call, directory, page, waitFor };
}

test('保存进度和新事件时一起登记待发消息，取消保存一起撤销', async t => {
  const { open, post, call, contacts } = fixture(t);
  const owner = open();
  const draft = { episode: 6, reminders: [reminder] };
  assert.equal((await post('updates/save', { ...draft, fail: true })).status, 400);
  assert.deepEqual(await call('updates/read'), { progress: [], events: [] });
  assert.deepEqual(await call('push/list'), []);
  const [record] = await call('updates/save', draft);
  assert.ok(record.id);
  assert.deepEqual(record, {
    id: record.id, channel: 'inbox', target: '值班组', dedupKey: 'series-6', attempts: 0, result: { status: 'pending' },
  });
  await owner.close();
  open();
  assert.deepEqual(await call('updates/read'), { progress: [6], events: ['第6集'] });
  assert.deepEqual(await call('push/list'), [record]);
  assert.deepEqual(contacts, []);
});

test('可靠推送详情单独授权，只能查看列表的访客拿不到逐次投递记录', async t => {
  const { open, post, call } = fixture(t);
  const owner = open({ detail: null });
  const [record] = await call('updates/save', { episode: 6, reminders: [reminder] });
  const query = { id: record.id };
  assert.equal((await post('push/detail', query)).status, 403);
  await owner.close();
  open();
  const list = await post('push/list', null, 'guest');
  assert.deepEqual((await list.json()).data, [record]);
  assert.equal((await post('push/detail', query, 'guest')).status, 403);
  assert.deepEqual(await call('push/detail', query), { record, attempts: [] });
});

test('获准查看详情的访客通过客户端按原消息编号核对回执，不会再次投递', async t => {
  const { getPushDetail } = await import('../src/packages/push/dist/client.mjs');
  const { open, call, contacts, waitFor } = fixture(t);
  const owner = open({ detail: 'guest' });
  owner.startBackground();
  t.mock.method(globalThis, 'fetch', (url, init) => owner.handle(new Request(new URL(url, 'http://product'), init), 'guest'));
  const [{ id }] = await call('updates/save', { episode: 6, reminders: [reminder] });
  const record = await waitFor(reminder.target, 'accepted');
  const detail = await getPushDetail({ id });
  assert.deepEqual(detail.record, record);
  assert.deepEqual(detail.attempts.map(item => item.result), [{ status: 'accepted', receipt: '42' }]);
  assert.deepEqual(await getPushDetail({ id }), detail);
  await owner.close();
  assert.deepEqual(contacts.filter(item => typeof item === 'object'), [{ target: reminder.target, message: reminder.message }]);
});

test('两个页面重试同一次失败，只向拒收渠道再发一次原消息，不重复保存业务结果', async t => {
  const { retryPush } = await import('../src/packages/push/dist/client.mjs');
  const sent = [];
  const declined = { status: 'failed', reason: '暂未获授权' };
  const receipt = { status: 'accepted', receipt: '授权后收到' };
  const { open, call, contacts, waitFor } = fixture(t);
  const checks = [];
  const tasks = createTasksModule([{
    name: '检查更新',
    trigger(submit) { void submit(); },
    async run({ id, call }) {
      checks.push(id);
      await call('updates', 'save', { episode: 6, reminders: [reminder, { ...reminder, channel: 'other', target: '另一组' }] });
    },
  }]);
  const owner = open({ extra: [tasks], override: {
    send(input, signal, id) {
      sent.push({ id, ...input });
      return sent.length === 1 ? declined : receipt;
    },
  } });
  owner.startBackground();
  const first = await waitFor(reminder.target, 'failed');
  const other = await waitFor('另一组', 'accepted');
  const { id, attempts } = first;
  t.mock.method(globalThis, 'fetch', (url, init) => owner.handle(new Request(new URL(url, 'http://product'), init), 'local'));
  const replies = await Promise.all([retryPush({ id, attempts }), retryPush({ id, attempts })]);
  assert.deepEqual(replies.map(item => item.retried).sort(), [false, true]);
  const retried = { ...first, attempts: 2, result: receipt };
  assert.deepEqual(replies.find(item => item.retried).record, retried);
  assert.deepEqual(new Set(await call('push/list')), new Set([retried, other]));
  const history = await call('push/detail', { id });
  assert.deepEqual(history.attempts.map(item => item.result), [declined, receipt]);
  assert.deepEqual(checks, [await call('push/sourceTask', { id })]);
  assert.deepEqual(await call('updates/read'), { progress: [6], events: ['第6集'] });
  await owner.close();
  const expected = { id, target: '值班组', message: '第6集已更新' };
  assert.deepEqual(sent, [expected, expected]);
  assert.equal(contacts.filter(item => item === '检查收件箱').length, 3);
  assert.deepEqual(contacts.filter(item => typeof item === 'object'), [{ target: '另一组', message: '第6集已更新' }]);
});

test('接管只有累计次数和最后失败的旧资料，手动重试后仍能按原序号核对拒收原因', async t => {
  const { defineModel } = require('../src/packages/extension-contract');
  const { open, call, contacts } = fixture(t);
  const failure = { status: 'failed', reason: '旧渠道拒收' };
  const LegacyReminder = defineModel('reminder', {
    channel: '', target: '', dedupKey: '', message: '', result: '', pending: true,
    digest: '', hidden: false, attempts: 0,
  });
  const legacy = open({ modules: [{
    id: 'push', models: [LegacyReminder],
    operations: {
      save({ channel, target, dedupKey, message }, use) {
        return use(LegacyReminder).create({
          channel, target: JSON.stringify(target), dedupKey, message: JSON.stringify(message),
          result: JSON.stringify(failure), pending: false, attempts: 3,
        }).$ref;
      },
    },
  }] });
  const id = await call('push/save', reminder);
  await legacy.close();
  const owner = open();
  const known = { attempt: 3, startedAt: null, endedAt: null, result: failure };
  assert.deepEqual((await call('push/detail', { id })).attempts, [known]);
  assert.equal((await call('push/retry', { id, attempts: 3 })).retried, true);
  await owner.close();
  open();
  const { record, attempts } = await call('push/detail', { id });
  assert.equal(record.attempts, 4);
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts[0], known);
  assert.equal(attempts[1].attempt, 4);
  assert.deepEqual(attempts[1].result, { status: 'accepted', receipt: '42' });
  assert.deepEqual(contacts, ['检查收件箱', { target: reminder.target, message: reminder.message }]);
});

test('手动重试再次被拒收，旧请求迟到不增加尝试，只有针对新失败的请求可以再试', async t => {
  const sent = [];
  const results = [
    { status: 'failed', reason: '缺少权限' },
    { status: 'failed', reason: '限流', retryable: true },
    { status: 'accepted', receipt: '42' },
  ];
  const { open, call, post, waitFor } = fixture(t, {
    send(_, signal, id) { sent.push(id); return results[sent.length - 1]; },
  });
  const owner = open({ retry: null });
  owner.startBackground();
  await call('updates/save', { episode: 6, reminders: [reminder] });
  const { id, attempts } = await waitFor(reminder.target, 'failed');
  const original = { id, attempts };
  assert.equal((await post('push/retry', original)).status, 403);
  await owner.close();
  const next = open();
  next.startBackground();
  assert.equal((await post('push/retry', original, 'guest')).status, 403);
  assert.equal((await post('push/retry', { id })).status, 400);
  const { record } = await call('push/retry', original);
  assert.deepEqual(record.result, results[1]);
  assert.equal(record.attempts, 2);
  await next.close();
  open().startBackground();
  assert.equal((await call('push/retry', original)).retried, false);
  assert.deepEqual(sent, [id, id]);
  const final = await call('push/retry', { id, attempts: record.attempts });
  assert.deepEqual(final.record.result, results[2]);
  assert.equal((await call('push/retry', { id, attempts: 3 })).retried, false);
  assert.deepEqual(sent, [id, id, id]);
  assert.deepEqual((await call('push/detail', { id })).attempts.map(item => item.result), results);
});

test('正在等待自动重试或已跳过的提醒不能手动重试', async t => {
  const sent = [];
  const { open, call, waitFor } = fixture(t, {
    availability() { return sent.length ? { available: false, reason: '限流' } : { available: true }; },
    send(input) { sent.push(input); return { status: 'failed', retryable: true, reason: '限流' }; },
  });
  const owner = open({ override: { immediateOnly: true } });
  const [skipped, pending] = await call('updates/save', {
    episode: 6, reminders: [reminder, { ...reminder, channel: 'other', target: '另一组' }],
  });
  assert.equal(skipped.result.status, 'skipped');
  for (const { id } of [skipped, pending]) assert.equal((await call('push/retry', { id, attempts: 1 })).retried, false);
  owner.startBackground();
  const waiting = await waitFor('另一组', 'pending', '限流');
  assert.equal((await call('push/retry', { id: waiting.id, attempts: waiting.attempts })).retried, false);
  await owner.close();
  assert.deepEqual(sent, [{ target: '另一组', message: '第6集已更新' }]);
});

test('手动重试在途和回执丢失时均不能重试，接管后也不重复发送', { timeout: 5000 }, async t => {
  const sending = Promise.withResolvers();
  const reply = Promise.withResolvers();
  const sent = [];
  const { open, call, waitFor } = fixture(t, {
    send({ target }, signal, id) {
      sent.push(id);
      if (target === '新组') return { status: 'accepted', receipt: '42' };
      if (sent.length === 1) return { status: 'failed', reason: '拒绝' };
      sending.resolve();
      return reply.promise;
    },
  });
  const owner = open();
  owner.startBackground();
  await call('updates/save', { episode: 6, reminders: [reminder] });
  const { id, attempts } = await waitFor(reminder.target, 'failed');
  const retry = call('push/retry', { id, attempts });
  await sending.promise;
  const latest = { id, attempts: 2 };
  try {
    assert.equal((await call('push/retry', latest)).retried, false);
    const detail = await call('push/detail', { id });
    assert.equal(detail.record.result.status, 'unconfirmed');
    assert.equal(detail.attempts[1].endedAt, null);
  } finally {
    reply.reject(new Error('连接中断'));
  }
  assert.deepEqual((await retry).record.result, { status: 'unconfirmed', reason: '连接中断' });
  await owner.close();
  open({ override: { deduplicates: true } }).startBackground();
  const [fresh] = await call('updates/save', { episode: 7, reminders: [{ ...reminder, target: '新组' }] });
  await waitFor('新组', 'accepted');
  assert.equal((await call('push/retry', latest)).retried, false);
  assert.deepEqual(sent, [id, id, fresh.id]);
});

test('接管后须按当前渠道重新检查原目标，不能在重试时改目标或正文', async t => {
  const sent = [];
  const { open, call, post, waitFor } = fixture(t, {
    send(input) { sent.push(input); return { status: 'failed', reason: '暂不受理' }; },
  });
  const owner = open();
  owner.startBackground();
  await call('updates/save', { episode: 6, reminders: [reminder] });
  const { id, attempts } = await waitFor(reminder.target, 'failed');
  await owner.close();
  const next = open({ override: { validateTarget: target => target === '值班组' ? '旧目标已失效' : undefined } });
  for (const data of [{ target: '新组' }, { message: '替换正文' }, { channel: 'other' }]) {
    assert.equal((await post('push/retry', { id, attempts, ...data })).status, 400);
  }
  assert.deepEqual(await call('push/retry', { id, attempts }), { retried: false, reason: '旧目标已失效' });
  await next.close();
  open({ override: { id: 'renamed' } });
  assert.equal((await call('push/retry', { id, attempts })).retried, false);
  assert.deepEqual(sent, [{ target: '值班组', message: '第6集已更新' }]);
});

test('同一提醒按渠道和目标独立登记，同文重试返回原记录，异文冲突撤销整次保存', async t => {
  const { open, post, call } = fixture(t);
  open();
  const group = { ...reminder, target: { id: '42', group: { title: '站务', region: '上海' } } };
  const reordered = { ...group, target: { group: { region: '上海', title: '站务' }, id: '42' } };
  const draft = { episode: 6, reminders: [reminder, group, { ...group, channel: 'other' }, reordered] };
  const records = await call('updates/save', draft);
  assert.deepEqual(records[3], records[1]);
  assert.equal(new Set(records.map(record => record.id)).size, 3);
  assert.deepEqual(await call('updates/save', draft), records);
  const previous = await call('updates/read');
  const conflict = await post('updates/save', {
    episode: 7, reminders: [{ ...reminder, dedupKey: 'next' }, { ...group, message: '第7集已更新' }],
  });
  assert.equal(conflict.status, 400);
  assert.match(await conflict.text(), /推送去重键/);
  assert.deepEqual(await call('updates/read'), previous);
  assert.deepEqual(new Set(await call('push/list')), new Set(records.slice(0, 3)));
});

test('持有者就绪后只在保存生效时联系渠道，同文重试核对原回执', { timeout: 5000 }, async t => {
  const { open, post, call, contacts } = fixture(t);
  const owner = open();
  owner.startBackground();
  const draft = { episode: 6, reminders: [reminder] };
  assert.equal((await post('updates/save', { ...draft, fail: true })).status, 400);
  const [pending] = await call('updates/save', draft);
  const [accepted] = await waitForDelivery(call);
  assert.deepEqual(accepted, { ...pending, attempts: 1, result: { status: 'accepted', receipt: '42' } });
  assert.deepEqual(await call('updates/save', draft), [accepted]);
  await owner.close();
  assert.deepEqual(contacts.filter(item => typeof item === 'object'), [{ target: '值班组', message: '第6集已更新' }]);
});

async function waitForDelivery(call) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const records = await call('push/list');
    if (records.length && records.every(row => row.result.status === 'accepted')) return records;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.fail('渠道尚未接受消息');
}

test('清理历史后仍按原记录去重，保留待发消息，即时发送互不影响', async t => {
  const { open, call, post, contacts } = fixture(t);
  const owner = open();
  owner.startBackground();
  const draft = { episode: 6, reminders: [reminder] };
  await call('updates/save', draft);
  const [accepted] = await waitForDelivery(call);
  const direct = await call('push/send', { channel: 'inbox', target: '值班组', message: '第6集已更新' });
  assert.notEqual(direct.id, accepted.id);
  assert.equal((await post('push/detail', { id: direct.id })).status, 400);
  await owner.close();
  const next = open();
  const [pending] = await call('updates/save', { episode: 7, reminders: [{ ...reminder, dedupKey: 'next' }] });
  assert.equal(await call('push/clearHistory'), 2);
  assert.equal((await post('push/detail', { id: accepted.id })).status, 400);
  assert.deepEqual(await call('push/list'), [pending]);
  await next.close();
  open();
  assert.deepEqual(await call('updates/save', draft), [accepted]);
  assert.equal((await post('updates/save', { episode: 8, reminders: [{ ...reminder, message: '新正文' }] })).status, 400);
  assert.deepEqual(await call('push/list'), [pending]);
  assert.deepEqual(contacts.filter(item => typeof item === 'object'), [
    { target: '值班组', message: '第6集已更新' }, { target: '值班组', message: '第6集已更新' },
  ]);
});

test('清理已结束的可靠推送同时移除逐次历史，保留发送结果待确认的经过', async t => {
  let busy = true;
  const { open, directory, call, waitFor } = fixture(t, {
    send({ target }) {
      if (target === '断线') return { status: 'unconfirmed', reason: '连接中断' };
      if (!busy) return { status: 'accepted', receipt: '完成' };
      busy = false;
      return { status: 'failed', retryable: true, reason: '本次限流' };
    },
  });
  open({ extra: [historyBackup(directory)] }).startBackground();
  await call('updates/save', { episode: 6, reminders: [reminder, { ...reminder, target: '断线' }] });
  await waitFor(reminder.target, 'accepted');
  const { id } = await waitFor('断线', 'unconfirmed', '连接中断');
  const backup = async () => {
    await call('transfer/export');
    return readFileSync(join(directory, '..', 'backup.jsonl'), 'utf8');
  };
  assert.match(await backup(), /本次限流/);
  assert.equal(await call('push/clearHistory'), 1);
  assert.doesNotMatch(await backup(), /本次限流/);
  const { attempts } = await call('push/detail', { id });
  assert.deepEqual(attempts.map(item => item.result), [{ status: 'unconfirmed', reason: '连接中断' }]);
});

test('即使业务层捕获推送去重键冲突，本次保存仍须撤销', async t => {
  const { open, post, call } = fixture(t);
  open();
  await call('updates/save', { episode: 6, reminders: [reminder] });
  const response = await post('updates/ignoreConflict', { ...reminder, message: '另一条消息' });
  assert.equal(response.status, 400);
  assert.deepEqual(await call('updates/read'), { progress: [6], events: ['第6集'] });
});

test('保存前后分别强退，接管时按同一进度和事件续发原目标的待发消息', { timeout: 30000 }, async t => {
  const { open, directory, page, call, contacts } = fixture(t);
  const interrupt = phase => runHostFixture(process.execPath, 'reliable-push-save.cjs', [directory, page, phase], true);
  const before = await interrupt('before');
  assert.deepEqual(before.contacts, []);
  assert.equal(before.records[0].result.status, 'pending');
  const first = open();
  assert.deepEqual(await call('updates/read'), { progress: [], events: [] });
  assert.deepEqual(await call('push/list'), []);
  await first.close();
  const after = await interrupt('after');
  assert.deepEqual(after.contacts, []);
  const next = open();
  assert.deepEqual(await call('updates/read'), { progress: [6], events: ['第6集'] });
  assert.deepEqual(await call('push/list'), after.records);
  assert.deepEqual(contacts, []);
  next.startBackground();
  const [accepted] = await waitForDelivery(call);
  assert.equal(accepted.id, after.records[0].id);
  assert.deepEqual(contacts.filter(item => typeof item === 'object'), [{ target: '值班组', message: '第6集已更新' }]);
});

test('未启用可靠推送时保存不依赖推送，启用后也只能登记，不能直接写其他模块', async t => {
  const { open, call, post } = fixture(t);
  const plain = open({ modules: [updates] });
  await call('updates/save', { episode: 6, reminders: [] });
  assert.equal((await post('updates/save', { episode: 7, reminders: [reminder] })).status, 400);
  await plain.close();
  const other = {
    id: 'other',
    operations: {
      write(_, use) {
        registerPush(use, reminder);
        use(updates.models[0]).remove({});
      },
    },
  };
  open({ extra: [other] });
  await assert.rejects(post('other/write'), /本模块未注册模型/);
  assert.equal((await post('push/registerPush', reminder)).status, 404);
  assert.deepEqual(await call('push/list'), []);
  assert.deepEqual(await call('updates/read'), { progress: [6], events: ['第6集'] });
});

test('明确拒绝时停止，暂时未受理时有限重试并保留最终回执或原因', async t => {
  const sent = [];
  const { open, call, waitFor } = fixture(t, {
    send({ target }, signal, id) {
      sent.push({ id, target, at: Date.now() });
      if (target === '拒绝') return { status: 'failed', reason: '无权发送' };
      if (target === '恢复' && sent.filter(item => item.target === target).length === 2) {
        return { status: 'accepted', receipt: '补发成功' };
      }
      return { status: 'failed', reason: '渠道繁忙', retryable: true };
    },
  });
  const first = open();
  first.startBackground();
  const draft = { episode: 6, reminders: ['拒绝', '恢复', '繁忙'].map(target => ({ ...reminder, target })) };
  const initial = await call('updates/save', draft);
  const rejected = await waitFor('拒绝', 'failed');
  const delivered = await waitFor('恢复', 'accepted');
  const failed = await waitFor('繁忙', 'failed');
  assert.deepEqual(rejected, { ...initial[0], attempts: 1, result: { status: 'failed', reason: '无权发送' } });
  assert.deepEqual(delivered, { ...initial[1], attempts: 2, result: { status: 'accepted', receipt: '补发成功' } });
  assert.equal(failed.attempts, 3);
  assert.equal(failed.result.reason, '渠道繁忙');
  await first.close();
  const next = open();
  next.startBackground();
  assert.deepEqual(await call('updates/save', draft), [rejected, delivered, failed]);
  const busy = { status: 'failed', reason: '渠道繁忙', retryable: true };
  for (const [record, expected] of [
    [rejected, [{ status: 'failed', reason: '无权发送' }]],
    [delivered, [busy, { status: 'accepted', receipt: '补发成功' }]],
    [failed, [busy, busy, busy]],
  ]) {
    const detail = await call('push/detail', { id: record.id });
    assert.deepEqual(detail.record, record);
    assert.deepEqual(detail.attempts.map(item => item.result), expected);
    const requests = sent.filter(item => item.id === record.id);
    assert.equal(requests.length, expected.length);
    for (const [index, { attempt, startedAt, endedAt }] of detail.attempts.entries()) {
      assert.equal(attempt, index + 1);
      assert.equal(requests[index].target, record.target);
      assert.ok(startedAt <= requests[index].at && requests[index].at <= endedAt && endedAt <= Date.now());
    }
  }
  await next.close();
  assert.deepEqual(sent.map(item => item.target).sort(), ['拒绝', '恢复', '恢复', '繁忙', '繁忙', '繁忙'].sort());
});

test('渠道接收后断线，仅在声明按提醒编号去重时携带同一编号重试', async t => {
  const { createServer } = require('node:http');
  const received = new Map();
  const requests = [];
  const service = createServer((req, res) => {
    const id = req.headers['idempotency-key'];
    requests.push(id);
    if (received.has(id)) res.end(received.get(id));
    else {
      received.set(id, '回执 ' + received.size);
      req.socket.destroy();
    }
  });
  await new Promise(resolve => service.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => service.close(resolve)));
  const channel = {
    async send({ message }, signal, reminderId) {
      const response = await fetch('http://127.0.0.1:' + service.address().port, {
        method: 'POST', headers: { 'idempotency-key': reminderId }, body: message, signal,
      }).catch(() => { throw new Error('回执连接中断'); });
      return { status: 'accepted', receipt: await response.text() };
    },
  };
  const { open, call, waitFor } = fixture(t, channel);
  const owner = open();
  owner.startBackground();
  const [unsafe] = await call('updates/save', { episode: 6, reminders: [reminder] });
  const unknown = await waitFor('值班组', 'unconfirmed', '回执连接中断');
  await owner.close();
  assert.deepEqual(requests, [unsafe.id]);
  const next = open({ override: { deduplicates: true } });
  next.startBackground();
  const [safe] = await call('updates/save', { episode: 7, reminders: [{ ...reminder, target: '另一组' }] });
  const accepted = await waitFor('另一组', 'accepted');
  assert.deepEqual(accepted, { ...safe, attempts: 2, result: { status: 'accepted', receipt: '回执 1' } });
  assert.deepEqual(await waitFor('值班组', 'unconfirmed'), unknown);
  const first = await call('push/detail', { id: unsafe.id });
  assert.deepEqual(first.attempts.map(item => item.result), [{ status: 'unconfirmed', reason: '回执连接中断' }]);
  const second = await call('push/detail', { id: safe.id });
  assert.deepEqual(second.attempts.map(item => item.result), [
    { status: 'unconfirmed', reason: '回执连接中断' },
    { status: 'accepted', receipt: '回执 1' },
  ]);
  assert.ok(second.attempts.every(item => item.endedAt !== null));
  assert.deepEqual(requests, [unsafe.id, safe.id, safe.id]);
  assert.equal(received.size, 2);
});

test('在途强退后保留发送结果待确认，前后两端均保证去重才可续发原提醒', { timeout: 30000 }, async t => {
  for (const [before, after] of [[true, true], [true, false], [false, true], [false, false]]) {
    const received = [];
    const { directory, page, open, call, waitFor } = fixture(t, {
      deduplicates: after,
      send({ target }, signal, id) { received.push({ target, id }); return { status: 'accepted', receipt: '42' }; },
    });
    const beforeSend = Date.now();
    const crashed = await runHostFixture(process.execPath, 'reliable-push-handoff.cjs',
      [directory, page, 'sending', before ? 'deduplicate' : 'plain'], true);
    const owner = open();
    const [unknown] = await call('push/list');
    assert.equal(unknown.result.status, 'unconfirmed');
    assert.equal(unknown.attempts, 1);
    assert.deepEqual(crashed.received, [{ target: reminder.target, message: reminder.message, id: unknown.id }]);
    const detail = await call('push/detail', { id: unknown.id });
    assert.equal(detail.attempts.length, 1);
    const [{ startedAt }] = detail.attempts;
    assert.ok(startedAt >= beforeSend && startedAt <= Date.now());
    assert.deepEqual(detail, {
      record: unknown,
      attempts: [{ attempt: 1, startedAt, endedAt: null, result: { status: 'unconfirmed', reason: '尚未记录渠道回执' } }],
    });
    owner.startBackground();
    const [another] = await call('updates/save', { episode: 7, reminders: [{ ...reminder, target: '另一组' }] });
    await waitFor('另一组', 'accepted');
    if (before && after) {
      const receipt = await waitFor(reminder.target, 'accepted');
      assert.deepEqual(receipt, { ...unknown, attempts: 2, result: { status: 'accepted', receipt: '42' } });
      const resumed = await call('push/detail', { id: unknown.id });
      assert.deepEqual(resumed.attempts[0], detail.attempts[0]);
      assert.deepEqual(resumed.attempts[1].result, { status: 'accepted', receipt: '42' });
      assert.deepEqual(new Set(received), new Set([{ target: reminder.target, id: unknown.id }, { target: '另一组', id: another.id }]));
    } else {
      assert.deepEqual(await waitFor(reminder.target, 'unconfirmed'), unknown);
      assert.deepEqual(received, [{ target: '另一组', id: another.id }]);
    }
  }
});

function historyBackup(directory) {
  return createTransferModule({
    product: 'updates', file: join(directory, '..', 'backup.jsonl'),
    defaultTags: ['历史'], fields: pushHistoryFields(['历史']),
  });
}

test('即时发送、已清理和恢复的失败记录都不能重试，重复登记也不恢复正文', async t => {
  const sent = [];
  const { open, directory, call, post, waitFor } = fixture(t, {
    send(input, signal, id) { sent.push(id); return { status: 'failed', reason: '拒绝' }; },
  });
  const transfer = historyBackup(directory);
  const owner = open({ extra: [transfer] });
  owner.startBackground();
  const draft = { episode: 6, reminders: [reminder] };
  await call('updates/save', draft);
  const failed = await waitFor(reminder.target, 'failed');
  const request = { id: failed.id, attempts: failed.attempts };
  const history = await call('push/detail', { id: failed.id });
  const direct = await call('push/send', reminder);
  assert.equal((await post('push/retry', { id: direct.id, attempts: 1 })).status, 400);
  await call('transfer/export');
  assert.equal(await call('push/clearHistory'), 2);
  assert.equal((await call('push/retry', request)).retried, false);
  await call('transfer/import', { replace: true });
  await owner.close();
  open({ extra: [transfer] }).startBackground();
  assert.deepEqual(await call('updates/save', draft), [failed]);
  assert.equal((await call('push/retry', request)).retried, false);
  assert.deepEqual(await call('push/detail', { id: failed.id }), history);
  assert.deepEqual(sent, [failed.id, undefined]);
});

test('接管原目录继续发送，恢复同一历史跳过待发消息且保留既有回执和去重依据', async t => {
  const { open, directory, call, waitFor, contacts } = fixture(t);
  const transfer = historyBackup(directory);
  const first = open({ extra: [transfer] });
  first.startBackground();
  await call('updates/save', { episode: 6, reminders: [reminder] });
  const accepted = await waitFor(reminder.target, 'accepted');
  const detail = await call('push/detail', { id: accepted.id });
  assert.deepEqual(detail.attempts.map(item => item.result), [{ status: 'accepted', receipt: '42' }]);
  await first.close();
  const draft = { episode: 7, reminders: [{ ...reminder, target: '未发送' }] };
  const origin = open({ extra: [transfer] });
  const [pending] = await call('updates/save', draft);
  await call('transfer/export');
  await origin.close();
  const next = open({ extra: [transfer] });
  next.startBackground();
  const resumed = await waitFor('未发送', 'accepted');
  assert.equal(resumed.id, pending.id);
  await call('transfer/import', { replace: true });
  const skipped = await waitFor('未发送', 'skipped');
  assert.equal(skipped.id, pending.id);
  assert.match(skipped.result.reason, /备份/);
  assert.deepEqual(await call('updates/save', draft), [skipped]);
  assert.deepEqual(await waitFor(reminder.target, 'accepted'), accepted);
  assert.deepEqual(await call('push/detail', { id: accepted.id }), detail);
  assert.deepEqual(await call('push/detail', { id: skipped.id }), { record: skipped, attempts: [] });
  await call('updates/save', { episode: 8, reminders: [{ ...reminder, target: '新提醒' }] });
  await waitFor('新提醒', 'accepted');
  await next.close();
  assert.deepEqual(contacts.filter(item => typeof item === 'object').map(item => item.target), [
    reminder.target, '未发送', '新提醒',
  ]);
});

test('导入在途的备份只供核对，渠道支持去重时同样不续发', { timeout: 30000 }, async t => {
  const { open, directory, page, call, waitFor, contacts } = fixture(t, { deduplicates: true });
  await runHostFixture(process.execPath, 'reliable-push-handoff.cjs', [directory, page, 'sending', 'deduplicate'], true);
  const transfer = historyBackup(directory);
  const first = open({ extra: [transfer] });
  const [unknown] = await call('push/list');
  assert.equal(unknown.result.status, 'unconfirmed');
  await call('transfer/export');
  await call('transfer/import', { replace: true });
  await first.close();
  const next = open({ extra: [transfer] });
  next.startBackground();
  await call('updates/save', { episode: 7, reminders: [{ ...reminder, target: '新提醒' }] });
  await waitFor('新提醒', 'accepted');
  assert.deepEqual(await call('updates/save', { episode: 6, reminders: [reminder] }), [unknown]);
  await next.close();
  assert.deepEqual(contacts.filter(item => typeof item === 'object').map(item => item.target), ['新提醒']);
});

test('渠道暂不可用时更新原因，恢复后无需打开页面即可向原目标续发', async t => {
  let reason = '凭据缺失';
  const { open, call, waitFor, contacts } = fixture(t, {
    availability() { return reason ? { available: false, reason } : { available: true }; },
  });
  const owner = open();
  owner.startBackground();
  const [pending] = await call('updates/save', { episode: 6, reminders: [reminder] });
  await waitFor(reminder.target, 'pending', reason);
  reason = '渠道维护';
  const waiting = await waitFor(reminder.target, 'pending', reason);
  assert.equal(waiting.attempts, 0);
  reason = '';
  const delivered = await waitFor(reminder.target, 'accepted');
  assert.deepEqual(delivered, { ...pending, attempts: 1, result: { status: 'accepted', receipt: '42' } });
  assert.deepEqual(contacts, [{ target: reminder.target, message: reminder.message }]);
});

test('桌面 App 和 Server 双向接管，保存后强退由另一端自动续发，交还后不重复', { timeout: 90000 }, async t => {
  for (const [before, after] of [[electron, process.execPath], [process.execPath, electron]]) {
    const { directory, page } = fixture(t);
    const run = (host, phase) => runHostFixture(host, 'reliable-push-handoff.cjs',
      [directory, page, phase, 'plain'], phase === 'pending');
    const saved = await run(before, 'pending');
    assert.equal(saved.record.result.status, 'pending');
    assert.deepEqual(saved.received, []);
    const accepted = await run(after, 'resume');
    assert.deepEqual(accepted.record, { ...saved.record, attempts: 1, result: { status: 'accepted', receipt: '42' } });
    assert.deepEqual(accepted.received, [{ id: saved.record.id, target: reminder.target, message: reminder.message }]);
    assert.deepEqual(accepted.detail.record, accepted.record);
    assert.deepEqual(accepted.detail.attempts.map(item => item.result), [{ status: 'accepted', receipt: '42' }]);
    assert.deepEqual(await run(before, 'inspect'), { record: accepted.record, received: [], detail: accepted.detail });
  }
});

test('同一提醒连续在途强退，接管次数不会重置安全重试上限', { timeout: 30000 }, async t => {
  const { open, directory, page, call, waitFor, contacts } = fixture(t, { deduplicates: true });
  const ids = [];
  for (let i = 0; i < 3; i++) {
    const { received } = await runHostFixture(process.execPath, 'reliable-push-handoff.cjs',
      [directory, page, 'sending', 'deduplicate'], true);
    ids.push(received[0].id);
  }
  const owner = open();
  owner.startBackground();
  await call('updates/save', { episode: 7, reminders: [{ ...reminder, target: '新提醒' }] });
  await waitFor('新提醒', 'accepted');
  const unknown = await waitFor(reminder.target, 'unconfirmed');
  assert.deepEqual(ids, [unknown.id, unknown.id, unknown.id]);
  assert.equal(unknown.attempts, 3);
  const detail = await call('push/detail', { id: unknown.id });
  assert.deepEqual(detail.attempts.map(item => [item.attempt, item.endedAt, item.result.status]), [
    [1, null, 'unconfirmed'], [2, null, 'unconfirmed'], [3, null, 'unconfirmed'],
  ]);
  assert.deepEqual(contacts.filter(item => typeof item === 'object').map(item => item.target), ['新提醒']);
});
