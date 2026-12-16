const assert = require('node:assert/strict');
const { cpSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { bindProductDirectory, DataDirectoryInUseError, openProduct } = require('../src/packages/core');
const { createPushModule } = require('../src/packages/push');
const { serve } = require('../src/packages/server');
const { createTasksModule } = require('../src/packages/tasks');
const { updates, reminder } = require('./fixtures/reliable-push-save.cjs');
const { planClock } = require('./fixtures/plan-clock.cjs');
const { request } = require('./fixtures/task-host.cjs');

async function call(session, path, input = null) {
  const response = await session.handle(new Request('http://product/api/modules/' + path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
  }), 'local');
  assert.equal(response.status, 200);
  return (await response.json()).data;
}

async function fixture(t) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'noyau portable ')));
  const page = join(root, 'page');
  const original = join(root, '原目录');
  const moved = join(root, '新位置');
  mkdirSync(page);
  writeFileSync(join(page, 'index.html'), '便携版');
  const clock = planClock('2026-06-01T00:00Z');
  const received = [];
  const tasks = createTasksModule([{ name: '检查更新', run({ id }) { received.push(id); } }], { clock });
  const push = createPushModule([{
    id: 'inbox', availability: () => ({ available: true }),
    send({ message }) { received.push(message); return { status: 'accepted', receipt: '42' }; },
  }], { reliable: true });
  const product = { page, modules: [updates, tasks, push], managementAccess: { tasks: { createPlan: 'local' } } };
  const sessions = [];
  t.after(async () => {
    for (const session of sessions) await session.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  function open(path, choose) {
    const session = openProduct(product, join(path, 'data'), { portable: { choose } });
    sessions.push(session);
    return session;
  }
  const initial = open(original);
  const [saved] = await call(initial, 'updates/save', { episode: 6, reminders: [reminder] });
  await call(initial, 'tasks/createPlan', { name: '检查更新', kind: 'daily', time: '09:00', timeZone: 'Asia/Shanghai' });
  await initial.close();
  clock.set('2026-06-04T03:00Z');
  return { root, original, moved, received, product, open, saved };
}

test('移动后未确认时 Server 暂停后台，确认原资料后只补最近一次并续发原消息', async t => {
  const { root, original, moved, received, product, open, saved } = await fixture(t);
  renameSync(original, moved);
  const server = await serve(product, join(moved, 'data'), 0);
  try {
    assert.deepEqual(await request(['updates', 'read'], server.url), { progress: [6], events: ['第6集'] });
    assert.deepEqual(await request(['tasks'], server.url), []);
    assert.deepEqual(await request(['push'], server.url), [saved]);
    assert.deepEqual(received, []);
  } finally { await server.close(); }
  const owner = open(moved, () => 'original');
  owner.startBackground();
  for (let i = 0; received.length < 2 && i < 100; i++) await delay(10);
  const [run] = await call(owner, 'tasks/list');
  assert.deepEqual(received.sort(), [reminder.message, run.id].sort());
  const [record] = await call(owner, 'push/list');
  assert.equal(record.id, saved.id);
  assert.equal(record.result.status, 'accepted');
  const alias = join(root, '别名');
  symlinkSync(moved, alias, 'junction');
  assert.throws(() => open(alias), DataDirectoryInUseError);
  await owner.close();
  const reopened = open(alias);
  reopened.startBackground();
  assert.deepEqual(await call(reopened, 'tasks/list'), [run]);
  await reopened.close();
});

test('独立副本能编辑，重开或交给 Server 仍暂停，明确启用后才开始工作', async t => {
  const { original, moved, received, product, open, saved } = await fixture(t);
  cpSync(original, moved, { recursive: true });
  const copy = open(moved, () => 'copy');
  copy.startBackground();
  await call(copy, 'updates/save', { episode: 7, reminders: [] });
  assert.deepEqual(await call(copy, 'tasks/list'), []);
  await copy.close();
  const server = await serve(product, join(moved, 'data'), 0);
  try {
    assert.deepEqual(await request(['updates', 'read'], server.url), { progress: [7], events: ['第6集', '第7集'] });
    assert.deepEqual(await request(['tasks'], server.url), []);
    assert.deepEqual(await request(['push'], server.url), [saved]);
  } finally { await server.close(); }
  const source = open(original);
  assert.deepEqual(await call(source, 'updates/read'), { progress: [6], events: ['第6集'] });
  const reopened = open(moved, () => 'original');
  reopened.startBackground();
  await delay(30);
  assert.deepEqual(received, []);
  await reopened.close();
  const active = open(moved, () => 'resume');
  active.startBackground();
  for (let i = 0; received.length < 2 && i < 100; i++) await delay(10);
  assert.equal((await call(active, 'push/list'))[0].result.status, 'accepted');
  assert.deepEqual(received.sort(), [reminder.message, (await call(active, 'tasks/list'))[0].id].sort());
});

test('相同布局的固定安装也不能改成便携绑定，便携目录升级始终核对同级资料目录', t => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'noyau portable binding ')));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const fixed = join(root, 'fixed');
  const portable = join(root, 'portable');
  const moved = join(root, 'moved');
  mkdirSync(join(fixed, 'program'), { recursive: true });
  mkdirSync(join(portable, 'program'), { recursive: true });
  const bind = (path, directory = join(path, 'data')) =>
    bindProductDirectory(join(path, 'program'), directory, { portable: true });
  bindProductDirectory(join(fixed, 'program'), join(fixed, 'data'));
  assert.throws(() => bind(fixed), /便携/);
  assert.throws(() => bind(portable), { code: 'ENOENT' });
  mkdirSync(join(portable, 'data'));
  assert.equal(bind(portable), join(portable, 'data'));
  renameSync(portable, moved);
  assert.equal(bind(moved), join(moved, 'data'));
  assert.throws(() => bind(moved, join(fixed, 'data')), /便携/);
  assert.throws(() => bindProductDirectory(join(moved, 'program'), join(moved, 'data')), /便携/);
  assert.throws(() => bindProductDirectory(join(moved, 'data'), join(moved, 'data'), { portable: true }), /便携|分别存放/);
});
