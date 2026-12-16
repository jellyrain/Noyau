const assert = require('node:assert/strict');
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { openProduct } = require('../src/packages/core');
const { createPushModule, registerPush } = require('../src/packages/push');
const { updates, reminder } = require('./fixtures/reliable-push-save.cjs');
const { runHostFixture } = require('./fixtures/run-host.cjs');

function fixture(t) {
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
  };
  let session;
  t.after(async () => {
    await session?.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  function open({ modules, extra = [] } = {}) {
    const push = createPushModule([inbox, { ...inbox, id: 'other' }], { reliable: true });
    session = openProduct({
      page, modules: modules ?? [updates, push, ...extra],
      managementAccess: modules ? undefined : { push: { clearHistory: 'local' } },
    }, directory);
    return session;
  }
  function post(path, input = null) {
    return session.handle(new Request('http://product/api/modules/' + path, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
    }), 'local');
  }
  async function call(path, input) {
    const response = await post(path, input);
    assert.equal(response.status, 200);
    return (await response.json()).data;
  }
  return { open, contacts, post, call, directory, page };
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
    id: record.id, channel: 'inbox', target: '值班组', dedupKey: 'series-6', result: { status: 'pending' },
  });
  await owner.close();
  open();
  assert.deepEqual(await call('updates/read'), { progress: [6], events: ['第6集'] });
  assert.deepEqual(await call('push/list'), [record]);
  assert.deepEqual(contacts, []);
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
  assert.deepEqual(accepted, { ...pending, result: { status: 'accepted', receipt: '42' } });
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
  await owner.close();
  const next = open();
  const [pending] = await call('updates/save', { episode: 7, reminders: [{ ...reminder, dedupKey: 'next' }] });
  assert.equal(await call('push/clearHistory'), 2);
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
