const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const {
  openProduct, defineModel, createTransferModule, createNotesProduct, tasks, push,
} = require('./fixtures/transfer-product.cjs');

function fixture(t, addressTags = ['设置'], options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'noyau-transfer-'));
  const file = join(root, 'product.jsonl');
  const Setting = defineModel('setting', { address: '', key: '', privateKey: '', progress: 0, memo: '' });
  const settings = { id: 'settings', models: [Setting], operations: {
    save(input, use) { return use(Setting).create(input); },
    read(_, use) { return use(Setting).get({}); },
  } };
  const transfer = createTransferModule({ product: 'example', file, defaultTags: ['设置'], fields: {
    'settings:setting': { address: addressTags, key: ['设置', '凭据'], privateKey: ['凭据'], progress: ['进度'] },
  }, ...options });
  const sessions = [];
  t.after(async () => {
    for (const session of sessions) await session.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  function open(name, modules = [settings, transfer], page = join(__dirname, '../src/examples/notes/dist/ui/vue'), managementAccess = { transfer: { import: 'local' } }) {
    const session = openProduct({ page, modules, managementAccess }, join(root, name));
    sessions.push(session);
    return async (module, operation, input = null, entry = 'local') => {
      const response = await session.handle(new Request('http://product/api/modules/' + module + '/' + operation, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
      }), entry);
      if (!response.ok) throw Object.assign(new Error(await response.text()), {
        status: response.status, outcome: response.headers.get('noyau-operation-outcome'),
      });
      return (await response.json()).data;
    };
  }
  return { root, file, open, startLast: () => sessions.at(-1).startBackground(), closeLast: () => sessions.pop().close() };
}

function readingFixture(t) {
  const { file, open, closeLast } = fixture(t);
  const reading = 'library:reading';
  const favorites = 'library:favorite';
  const required = { [reading]: ['title', 'chapter'] };
  const step = {
    required,
    convert(records) {
      return records.map(row => row.model !== reading ? row : {
        ...row, fields: { title: row.fields.title, progress: row.fields.chapter + 1 },
      });
    },
  };
  function library(name, dataVersion, steps = { 1: step }) {
    const old = dataVersion === 1;
    const Reading = defineModel('reading', old ? { title: '', chapter: 0 } : { title: '', progress: 0 });
    const Favorite = defineModel('favorite', { title: '', memo: '' });
    const tags = ['已读'];
    return open(name, [
      {
        id: 'library', models: [Reading, Favorite],
        operations: {
          read(input, use) { return use(Reading).create(input); },
          star(input, use) { return use(Favorite).create(input); },
          list(_, use) { return { reading: use(Reading).get({}), favorites: use(Favorite).get({}) }; },
        },
      },
      createTransferModule({
        product: 'books', file, dataVersion, defaultTags: tags, confirmImport: true,
        fields: {
          [reading]: old ? { title: ['已读', '目录'], chapter: tags } : { title: tags, progress: tags },
          [favorites]: { title: ['收藏'], memo: ['收藏'] },
        },
        conversion: { steps, previewFields: { [reading]: ['title', 'progress'], [favorites]: ['title'] } },
      }),
    ], undefined, { transfer: { preview: 'guest', cancelImport: 'local', import: 'local' } });
  }
  const source = library('source', 1);
  return { file, source, library, step, closeLast };
}

test('只导出 v1 已读记录，预览转换后的进度和将移除的收藏，取消后原资料不变', async t => {
  const { file, source, library } = readingFixture(t);
  const book = await source('library', 'read', { title: '星空', chapter: 6 });
  await source('library', 'star', { title: '未导出' });
  assert.equal(await source('transfer', 'export'), 1);
  const original = readFileSync(file);
  const target = library('target', 2);
  const favorite = await target('library', 'star', { title: '月亮', memo: '私人备注' });
  const preview = await target('transfer', 'preview', null, 'guest');
  assert.deepEqual(preview.conversion, {
    from: 1, to: 2,
    incoming: [{ model: 'library:reading', ref: book.$ref, fields: { title: '星空', progress: 7 } }],
    removed: [{ model: 'library:favorite', ref: favorite.$ref, fields: { title: '月亮' } }],
  });
  assert.deepEqual(preview.incoming.models, { 'library:reading': 1 });
  assert.deepEqual(preview.removed.models, { 'library:favorite': 1 });
  assert.doesNotMatch(JSON.stringify(preview), /私人备注|未导出|chapter/);
  const approval = { token: preview.token };
  await assert.rejects(target('transfer', 'cancelImport', approval, 'guest'), { status: 403 });
  assert.deepEqual(await target('library', 'list'), { reading: [], favorites: [favorite] });
  await target('transfer', 'cancelImport', approval);
  await assert.rejects(target('transfer', 'import', approval), { status: 409 });
  assert.deepEqual(await target('library', 'list'), { reading: [], favorites: [favorite] });
  assert.deepEqual(readFileSync(file), original);
});

test('跨版本恢复须单独授权确认，重开后只保留旧包转换的已读进度', async t => {
  const { source, library, closeLast } = readingFixture(t);
  const book = await source('library', 'read', { title: '星空', chapter: 6 });
  await source('transfer', 'export');
  const target = library('target', 2);
  const favorite = await target('library', 'star', { title: '月亮' });
  await assert.rejects(target('transfer', 'import', { replace: true }), { status: 409 });
  const { token } = await target('transfer', 'preview', null, 'guest');
  await assert.rejects(target('transfer', 'import', { token }, 'guest'), { status: 403 });
  assert.deepEqual((await target('library', 'list')).favorites, [favorite]);
  assert.equal(await target('transfer', 'import', { token }), 1);
  await assert.rejects(target('transfer', 'import', { token }), { status: 409 });
  await closeLast();
  const restored = await library('target', 2)('library', 'list');
  assert.deepEqual(restored, { reading: [{ $ref: book.$ref, title: '星空', progress: 7 }], favorites: [] });
  t.diagnostic(JSON.stringify(restored));
});

test('确认时转换结果变化，即使只改了未展示的字段也须重新预览', async t => {
  const { source, library, step } = readingFixture(t);
  await source('library', 'read', { title: '星空', chapter: 6 });
  await source('library', 'star', { title: '明月' });
  await source('transfer', 'export', ['已读', '收藏']);
  let memo = '原备注';
  const target = library('target', 2, { 1: {
    ...step,
    convert(rows) {
      const converted = step.convert(rows);
      converted.find(row => row.model === 'library:favorite').fields.memo = memo;
      return converted;
    },
  } });
  const old = await target('library', 'star', { title: '保留' });
  const preview = await target('transfer', 'preview');
  assert.doesNotMatch(JSON.stringify(preview), /原备注/);
  memo = '新备注';
  await assert.rejects(target('transfer', 'import', { token: preview.token }), { status: 409, message: /转换.*重新预览/ });
  assert.deepEqual(await target('library', 'list'), { reading: [], favorites: [old] });
  const { token } = await target('transfer', 'preview');
  assert.equal(await target('transfer', 'import', { token }), 2);
  assert.equal((await target('library', 'list')).favorites[0].memo, memo);
});

test('确认返回转换后实际恢复的对象数，不能通过未启用预览的产品直接导入旧包', async t => {
  const { file, source, library, step } = readingFixture(t);
  await source('library', 'read', { title: '星空', chapter: 6 });
  await source('library', 'star', { title: '月亮' });
  assert.equal(await source('transfer', 'export', ['已读', '收藏']), 2);
  const direct = fixture(t, undefined, { file, product: 'books', dataVersion: 2 }).open('direct');
  await assert.rejects(direct('transfer', 'import', { replace: true }), /先预览/);
  const target = library('target', 2, { 1: {
    ...step,
    convert: rows => step.convert(rows.filter(row => row.model === 'library:reading')),
  } });
  const { token, incoming } = await target('transfer', 'preview');
  assert.equal(incoming.records, 1);
  assert.equal(await target('transfer', 'import', { token }), 1);
  assert.deepEqual((await target('library', 'list')).favorites, []);
});

test('每一步检查导出内容是否齐全，缺少已读记录或必需字段时不能用目标值和默认值补齐', async t => {
  const { source, library, step } = readingFixture(t);
  const target = library('target', 3, {
    1: step,
    2: { required: { 'library:reading': ['title', 'progress', 'edition'] }, convert: rows => rows },
  });
  const current = await target('library', 'read', { title: '星空', progress: 10 });
  await source('library', 'read', { title: '星空', chapter: 0 });
  for (const [tags, message] of [
    [[], /v1.*library:reading/],
    [['目录'], /v1.*library:reading\.chapter/],
    [['已读'], /v2.*library:reading\.edition/],
  ]) {
    await source('transfer', 'export', tags);
    await assert.rejects(target('transfer', 'preview'), { status: 400, message });
    assert.deepEqual((await target('library', 'list')).reading, [current]);
  }
});

test('预览只在临时副本中按当前模型校验转换结果，类型和对象引用错误在确认前返回', async t => {
  const { source, library, step } = readingFixture(t);
  await source('library', 'read', { title: '星空', chapter: 6 });
  await source('transfer', 'export');
  for (const [name, convert, message] of [
    ['type', ([row]) => [{ ...row, fields: { progress: '七' } }], /字段类型不符.*progress/],
    ['duplicate', ([row]) => step.convert([row, row]), /重复的快照对象引用/],
    ['malformed', () => [null], /转换.*无效/],
    ['exception', () => { throw new Error('私人备注'); }, /v1.*转换失败/],
  ]) {
    const target = library(name, 2, { 1: { ...step, convert } });
    const favorite = await target('library', 'star', { title: '月亮' });
    await assert.rejects(target('transfer', 'preview'), { status: 400, message });
    assert.deepEqual(await target('library', 'list'), { reading: [], favorites: [favorite] });
  }
});

test('分别核对产品、导出格式、资料版本、完整性和转换步骤，同版本预览不执行转换', async t => {
  const { source, file, library } = readingFixture(t);
  await source('library', 'read', { title: '星空', chapter: 6 });
  await source('transfer', 'export');
  const original = readFileSync(file, 'utf8');
  const target = library('target', 3);
  for (const [from, to, message] of [
    ['"product":"books"', '"product":"other"', /产品不匹配/],
    ['"format":2', '"format":99', /格式不匹配/],
    ['"dataVersion":1', '"dataVersion":"1.0.0"', /资料版本无效/],
    ['"dataVersion":1', '"dataVersion":4', /资料版本 v4.*v3/],
    ['星空', '月亮', /完整性/],
    ['星空', '星空', /v2.*v3.*转换步骤/],
  ]) {
    writeFileSync(file, original.replace(from, to));
    await assert.rejects(target('transfer', 'preview'), { status: 400, message });
  }
  assert.equal((await source('transfer', 'preview')).conversion, undefined);
  assert.equal((await source('library', 'list')).reading[0].chapter, 6);
  assert.deepEqual(await target('library', 'list'), { reading: [], favorites: [] });
});

async function historyFixture(t, planTime, convert) {
  const { root, file, open, startLast, closeLast } = fixture(t);
  const { createTasksModule, taskHistoryFields } = tasks;
  const { createPushModule, pushHistoryFields, registerPush } = push;
  const clock = require('./fixtures/plan-clock.cjs').planClock('2026-06-01T00:30Z');
  const tags = ['历史'];
  const name = '检查';
  const due = Promise.withResolvers();
  const sent = Promise.withResolvers();
  const received = [];
  const step = {
    required: { 'tasks:plan': ['time'] },
    convert(rows) {
      for (const row of rows) {
        if (row.model === 'tasks:plan') row.fields.time = planTime();
        convert?.(row);
      }
      return rows;
    },
  };
  function session(directory, dataVersion, afterSchedule) {
    const tasks = createTasksModule([{ name, run({ id }) { due.resolve(id); } }], { clock });
    if (afterSchedule) {
      const schedule = tasks.scheduleRestoredPlans;
      tasks.scheduleRestoredPlans = use => { schedule(use); afterSchedule(); };
    }
    return open(directory, [
      tasks,
      createPushModule([{
        id: 'test', availability: () => ({ available: true }),
        send(input) { received.push(input); sent.resolve(); return { status: 'accepted' }; },
      }], { reliable: true }),
      { id: 'checks', operations: { notify(_, use) {
        return registerPush(use, { channel: 'test', target: '测试群', message: '旧提醒', dedupKey: 'old' });
      } } },
      createTransferModule({
        file, product: 'checks', dataVersion, defaultTags: tags, confirmImport: true,
        fields: { ...taskHistoryFields(tags), ...pushHistoryFields(tags) },
        conversion: { steps: { 1: step }, previewFields: { 'tasks:plan': ['time'] } },
      }),
    ], undefined, {
      tasks: { run: 'local', createPlan: 'local', listPlans: 'local' },
      transfer: { preview: 'local', cancelImport: 'local', import: 'local' },
    });
  }
  const plan = { name, kind: 'daily', time: '09:00', timeZone: 'Asia/Shanghai' };
  const source = session('source', 1);
  const id = await source('tasks', 'run', { name });
  const message = await source('checks', 'notify');
  const enabled = await source('tasks', 'createPlan', plan);
  await source('tasks', 'createPlan', { ...plan, enabled: false });
  await source('transfer', 'export');
  await closeLast();
  return { root, file, clock, due, sent, received, id, message, enabled, plan, session, startLast, closeLast };
}

test('跨版本转换不能留下无法读取的推送历史或用默认值启用计划', async t => {
  let edit;
  const { session, plan } = await historyFixture(t, () => '10:00', row => edit(row));
  const target = session('target', 2);
  const original = await target('tasks', 'createPlan', plan);
  for (const [model, field, value, message] of [
    ['push:reminder', 'target', undefined, /接收目标/],
    ['push:reminder', 'target', '{', /接收目标/],
    ['push:reminder', 'target', 'null', /接收目标/],
    ['push:reminder', 'channel', undefined, /渠道/],
    ['push:reminder', 'result', '{"status":"unknown"}', /发送结果/],
    ['tasks:plan', 'enabled', undefined, /计划.*启用/],
    ['tasks:plan', 'name', undefined, /计划.*名称/],
    ['tasks:plan', 'catchUp', undefined, /计划.*补跑/],
    ['tasks:run', 'status', undefined, /任务.*状态/],
  ]) {
    edit = row => {
      if (row.model !== model) return;
      if (value === undefined) delete row.fields[field];
      else row.fields[field] = value;
    };
    await assert.rejects(target('transfer', 'preview'), { status: 400, message });
    assert.deepEqual(await target('tasks', 'listPlans'), [original]);
    assert.deepEqual(await target('push', 'list'), []);
  }
});

test('重排执行计划期间目标目录新增文件或导出包被替换，旧确认失效并保留原资料', async t => {
  const { root, file, plan, session } = await historyFixture(t, () => '10:00');
  const added = join(root, 'target', '新笔记.txt');
  const other = session('other', 1);
  const original = readFileSync(file);
  await other('transfer', 'export');
  const replacement = readFileSync(file);
  writeFileSync(file, original);
  let change = () => writeFileSync(added, '刚写入');
  const target = session('target', 2, () => change());
  const existing = await target('tasks', 'createPlan', plan);
  for (const message of [/目标资料.*重新预览/, /导出包.*重新预览/]) {
    const { token } = await target('transfer', 'preview');
    await assert.rejects(target('transfer', 'import', { token }), { status: 409, message });
    assert.deepEqual(await target('tasks', 'listPlans'), [existing]);
    assert.equal(readFileSync(added, 'utf8'), '刚写入');
    change = () => writeFileSync(file, replacement);
  }
});

test('旧包转换后预览跳过的任务和消息、重新安排的计划，失败或取消后仍按原计划执行', { timeout: 10000 }, async t => {
  let time = '25:00';
  const { session, startLast, clock, due, received, id, message, enabled, plan } = await historyFixture(t, () => time);
  const target = session('target', 2);
  startLast();
  const original = await target('tasks', 'createPlan', plan);
  await assert.rejects(target('transfer', 'preview'), /计划.*时刻/);
  time = '10:00';
  const preview = await target('transfer', 'preview');
  assert.deepEqual(preview.skipped, { tasks: [id], messages: [message.id] });
  assert.deepEqual(preview.rescheduledPlans, [enabled.id]);
  assert.deepEqual(preview.conversion.incoming.map(row => row.fields.time), ['10:00', '10:00']);
  assert.doesNotMatch(JSON.stringify(preview), /旧提醒|测试群/);
  await target('transfer', 'cancelImport', { token: preview.token });
  const { token } = await target('transfer', 'preview');
  time = '25:00';
  await assert.rejects(target('transfer', 'import', { token }), /重新预览/);
  assert.deepEqual(await target('tasks', 'listPlans'), [original]);
  assert.deepEqual(await target('tasks', 'list'), []);
  assert.deepEqual(await target('push', 'list'), []);
  clock.set('2026-06-01T01:00Z');
  const current = await due.promise;
  assert.equal((await target('tasks', 'listPlans'))[0].lastRunId, current);
  assert.deepEqual(received, []);
});

test('跨版本恢复略过旧任务和旧提醒，计划从恢复后的下次开始，直接接管原目录仍补跑和续发', { timeout: 10000 }, async t => {
  const { waitForSettledTasks } = require('./fixtures/task-host.cjs');
  const { clock, due, sent, received, id, message, enabled, session, startLast, closeLast } = await historyFixture(t, () => '10:00');
  const target = session('target', 2);
  startLast();
  const { token } = await target('transfer', 'preview');
  clock.set('2026-06-02T02:00Z');
  await target('transfer', 'import', { token });
  const plans = await target('tasks', 'listPlans');
  assert.equal(plans.find(row => row.id === enabled.id).nextAt, Date.parse('2026-06-03T02:00Z'));
  assert.equal(plans.find(row => !row.enabled).nextAt, null);
  assert.deepEqual(await target('tasks', 'list'), [{ id, name: '检查', status: 'skipped' }]);
  const [skipped] = await target('push', 'list');
  assert.equal(skipped.id, message.id);
  assert.equal(skipped.result.status, 'skipped');
  clock.set('2026-06-03T02:00Z');
  const next = await due.promise;
  assert.notEqual(next, id);
  assert.equal((await target('tasks', 'listPlans')).find(row => row.enabled).lastRunId, next);
  await closeLast();
  assert.deepEqual(received, []);

  const takeover = session('source', 1);
  startLast();
  await sent.promise;
  const original = await waitForSettledTasks(module => takeover(module, 'list'), t.signal);
  const resumed = (await takeover('tasks', 'listPlans')).find(row => row.enabled);
  assert.equal(resumed.lastScheduledAt, Date.parse('2026-06-03T01:00Z'));
  assert.deepEqual(original.filter(row => row.status === 'completed').map(row => row.id).sort(), [id, resumed.lastRunId].sort());
  assert.deepEqual(received.map(input => input.message), ['旧提醒']);
  t.diagnostic(JSON.stringify({ plans, skipped: skipped.result.status, original, received }));
});

test('按记录筛选标记时列出各组业务唯一键遗漏的字段，补齐后只恢复所选内容和原引用', async t => {
  const { file, open } = fixture(t);
  const Season = defineModel('season', { work: '', season: 0, slug: '', memo: '' }, {
    unique: [['work', 'season'], ['slug']],
  });
  const series = { id: 'series', models: [Season], operations: {
    save(input, use) { return use(Season).create(input); },
    list(_, use) { return use(Season).get({}, { orderBy: { season: 'asc' } }); },
  } };
  const transfer = createTransferModule({
    file, product: 'series', defaultTags: ['目录'], fields: {
      'series:season': {
        work: ['目录'],
        season: row => row.fields.season === 1 ? ['编号'] : ['目录'],
        slug: row => row.fields.season === 2 ? ['编号'] : ['目录'],
        memo: ['私有'],
      },
    },
  });
  const source = open('source', [series, transfer]);
  const first = await source('series', 'save', { work: '星空', season: 1, slug: '星空一', memo: '保密' });
  const second = await source('series', 'save', { work: '星空', season: 2, slug: '星空二', memo: '保密' });
  assert.equal(await source('transfer', 'export', ['无关']), 0);
  const before = readFileSync(file);
  await assert.rejects(source('transfer', 'export'), error => {
    assert.equal(error.status, 400);
    assert.match(error.message, /series:season\.season/);
    assert.match(error.message, /series:season\.slug/);
    assert.doesNotMatch(error.message, /星空|保密/);
    return true;
  });
  assert.deepEqual(readFileSync(file), before);
  assert.equal(await source('transfer', 'export', ['目录', '编号']), 2);
  assert.doesNotMatch(readFileSync(file, 'utf8'), /保密|memo/);
  const target = open('target', [series, transfer]);
  assert.equal(await target('transfer', 'import'), 2);
  assert.deepEqual(await target('series', 'list'), [{ ...first, memo: '' }, { ...second, memo: '' }]);
});

test('历史包的重复业务唯一键属于资料错误，整份替换也保留原目录', async t => {
  const { file, open, closeLast } = fixture(t);
  const source = open('source');
  for (const progress of [1, 2]) await source('settings', 'save', { address: '同一地址', progress });
  assert.equal(await source('transfer', 'export', ['设置', '进度']), 2);
  const legacy = open('legacy');
  assert.equal(await legacy('transfer', 'import'), 2);
  assert.equal((await legacy('settings', 'read')).length, 2);

  const Setting = defineModel('setting', { address: '', key: '', progress: 0 }, { unique: [['address']] });
  const settings = { id: 'settings', models: [Setting], operations: {
    save(input, use) { return use(Setting).create(input); },
    read(_, use) { return use(Setting).get({}); },
  } };
  const transfer = createTransferModule({
    product: 'example', file, defaultTags: ['设置'],
    fields: { 'settings:setting': { address: ['设置'], key: ['设置'], progress: ['进度'] } },
  });
  const target = open('target', [settings, transfer]);
  const invalid = { status: 400, outcome: 'rejected', message: /业务唯一键冲突.*settings:setting/ };
  await assert.rejects(target('transfer', 'import'), invalid);
  assert.deepEqual(await target('settings', 'read'), []);
  const original = await target('settings', 'save', { address: '保留的地址' });
  await assert.rejects(target('transfer', 'import'), { status: 409 });
  await assert.rejects(target('transfer', 'import', { replace: true }), invalid);
  assert.deepEqual(await target('settings', 'read'), [original]);
  await closeLast();
  const reopened = open('target', [settings, transfer]);
  assert.deepEqual(await reopened('settings', 'read'), [original]);
});

test('多季资料导入保留嵌套 JSON、空值和原字符串数组，未导出的集数使用默认值', async t => {
  const { file, open } = fixture(t);
  const product = require('../src/examples/series/product.cjs');
  const transfer = createTransferModule({
    file, product: 'series', defaultTags: ['剧集'], fields: {
      'series:season': {
        season: ['剧集'], details: ['剧集'], tags: ['剧集'],
        episodes: row => row.fields.season === 3 ? ['进度'] : ['剧集'],
      },
    },
  });
  const modules = [...product.modules, transfer];
  const source = open('source', modules, product.page);
  const original = await source('series', 'seed');
  assert.deepEqual(original.map(row => row.tags), [['已看', '收藏', '已看'], [], []]);
  assert.equal(await source('transfer', 'export'), 3);
  const target = open('target', modules, product.page);
  assert.equal(await target('transfer', 'import'), 3);
  assert.deepEqual(await target('series', 'list'), [original[0], original[1], { ...original[2], episodes: 1 }]);
  assert.deepEqual(await target('series', 'list', { tags: { contains: '收藏' } }), [original[0]]);
  assert.deepEqual(await target('series', 'list', { tags: ['已看', '已看', '收藏'] }), []);
  assert.equal(await source('transfer', 'export', ['剧集', '进度']), 3);
  assert.equal(await target('transfer', 'import', { replace: true }), 3);
  assert.deepEqual(await target('series', 'list'), original);
  assert.deepEqual(await target('series', 'list', { tags: [] }), original.slice(1));
});

test('接管保留待办进度，备份恢复在发布前将导入的待办转为历史', async t => {
  const { file, open, closeLast } = fixture(t);
  const Work = defineModel('work', { status: 'pending' });
  const work = {
    id: 'queue', models: [Work],
    operations: {
      add(_, use) { return use(Work).create({}); },
      list(_, use) { return use(Work).get({}); },
    },
    afterRestore(use) {
      use(Work).update({ status: 'pending' }, { status: 'skipped' });
    },
  };
  const transfer = createTransferModule({
    file, product: 'example', defaultTags: ['历史'], fields: { 'queue:work': { status: ['历史'] } },
  });
  const modules = [work, transfer];
  const source = open('source', modules);
  const original = await source('queue', 'add');
  await source('transfer', 'export');
  await closeLast();
  const takeover = open('source', modules);
  assert.deepEqual(await takeover('queue', 'list'), [original]);
  const target = open('target', modules);
  await target('transfer', 'import');
  const history = [{ ...original, status: 'skipped' }];
  assert.deepEqual(await target('queue', 'list'), history);
  await target('queue', 'add');
  await target('transfer', 'import', { replace: true });
  assert.deepEqual(await target('queue', 'list'), history);
});

test('并发保存标题和附件时导出，空目录读回同一版笔记与设置，排队发送和任务进度留在源端', async t => {
  const { root, open } = fixture(t);
  const { modules } = createNotesProduct('vue', join(root, 'source'));
  const [notes, ...otherModules] = modules;
  const halfway = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const source = open('source', [{ ...notes, operations: { ...notes.operations, async replace(target, use) {
    notes.operations.save({ target, changes: { title: '新标题' } }, use);
    halfway.resolve();
    await resume.promise;
    return notes.operations.save({ target, changes: { attachments: ['AIE='] } }, use);
  } } }, ...otherModules]);
  const note = await source('notes', 'save', { target: null, changes: { title: '旧标题', attachments: ['AP8='] } });
  await source('delivery', 'save', { address: '渠道地址', channelKey: '示例值', queued: ['待发'], progress: 7 });
  const saving = source('notes', 'replace', note);
  await halfway.promise;
  const exporting = source('transfer', 'export', { passphrase: '笔记交接' });
  resume.resolve();
  await Promise.all([saving, exporting]);
  const target = open('target', modules);
  await target('transfer', 'import', { passphrase: '笔记交接' });
  const [copy] = await target('notes', 'get', { $ref: note.$ref });
  assert.ok(['旧标题', '新标题'].includes(copy.title));
  assert.deepEqual([...Buffer.from(copy.attachments[0], 'base64')], copy.title === '旧标题' ? [0, 255] : [0, 129]);
  const settings = await target('delivery', 'read');
  assert.equal(settings.address, '渠道地址');
  assert.equal(settings.channelKey, '示例值');
  assert.deepEqual(settings.queued, []);
  assert.equal(settings.progress, 0);
  assert.deepEqual((await source('delivery', 'read')).queued, ['待发']);
});

test('产品可为个别记录的内容打标，只有命中标记的对象进入包', async t => {
  const { open } = fixture(t, row => row.fields.memo === '可移交' ? ['移交'] : []);
  const source = open('source');
  await source('settings', 'save', { address: '可移交的地址', memo: '可移交' });
  await source('settings', 'save', { address: '本机地址' });
  await source('transfer', 'export', ['移交']);
  const target = open('target');
  await target('transfer', 'import');
  assert.deepEqual((await target('settings', 'read')).map(row => row.address), ['可移交的地址']);
});

test('强制加密的标记要求口令，持有原资料可换口令导出并读回', async t => {
  const { open, file } = fixture(t, ['设置'], { requireEncryption: tags => tags.includes('设置') });
  const source = open('source');
  const saved = await source('settings', 'save', { address: '只放入密文的渠道地址' });
  await assert.rejects(source('transfer', 'export'), /口令/);
  const target = open('target');
  const old = await target('settings', 'save', { address: '旧目录' });
  for (const passphrase of ['第一次的口令', '换一条新口令']) {
    await source('transfer', 'export', { passphrase });
    const bytes = readFileSync(file);
    assert.ok(!bytes.includes(Buffer.from(saved.address)));
    assert.ok(!bytes.includes(Buffer.from(passphrase)));
    await assert.rejects(target('transfer', 'import', { passphrase: '错误的口令', replace: true }), /口令/);
    assert.deepEqual(await target('settings', 'read'), [old]);
  }
  const bytes = readFileSync(file);
  const damaged = Buffer.from(bytes);
  damaged[damaged.length - 1] ^= 1;
  writeFileSync(file, damaged);
  await assert.rejects(target('transfer', 'import', { passphrase: '换一条新口令', replace: true }), /损坏/);
  assert.deepEqual(await target('settings', 'read'), [old]);
  writeFileSync(file, bytes);
  await target('transfer', 'import', { passphrase: '换一条新口令', replace: true });
  assert.deepEqual(await target('settings', 'read'), [saved]);
});

test('从旧格式的明文导出包读回原始引用和字段', async t => {
  const { open, file } = fixture(t);
  const ref = 'settings:setting/53a12075-3d42-4788-9479-c57802ecad13';
  writeFileSync(file, [
    '{"format":1,"product":"example"}',
    JSON.stringify({ model: 'settings:setting', ref, fields: { address: '旧版渠道' } }),
    '{"count":1}',
    '',
  ].join('\n'));
  const target = open('target');
  assert.equal(await target('transfer', 'import'), 1);
  assert.deepEqual(await target('settings', 'read'), [{ $ref: ref, address: '旧版渠道', key: '', privateKey: '', progress: 0, memo: '' }]);
  writeFileSync(file, readFileSync(file, 'utf8').replace('旧版渠道', '损坏渠道'));
  await assert.rejects(target('transfer', 'import', { replace: true }), /旧格式/);
  assert.equal((await target('settings', 'read'))[0].address, '旧版渠道');
});

test('按默认或多个导出标记收录字段，双标字段只收一次，无标记字段跳过', async t => {
  const { file, open } = fixture(t);
  const source = open('source');
  const saved = await source('settings', 'save', { address: 'channel', key: 'shared', privateKey: 'secret', progress: 7, memo: 'local' });
  for (const [index, tags] of [null, ['设置', '凭据'], ['凭据'], []].entries()) {
    await source('transfer', 'export', tags);
    const contents = readFileSync(file, 'utf8');
    assert.equal(contents.split('"shared"').length - 1, tags?.length === 0 ? 0 : 1);
    assert.ok(!contents.includes('"local"'));
    assert.ok(!contents.includes('"progress"'));
    const target = open('target-' + index);
    await target('transfer', 'import');
    const expected = tags?.length === 0 ? [] : [{
      ...saved, address: tags?.length === 1 ? '' : 'channel', privateKey: tags ? 'secret' : '', progress: 0, memo: '',
    }];
    assert.deepEqual(await target('settings', 'read'), expected);
  }
});

test('导出进程在替换文件前被强制终止，既有包仍能导入并读回原附件', async t => {
  const f = fixture(t);
  const directory = join(f.root, 'source');
  const { modules } = createNotesProduct('vue', directory);
  const source = f.open('source', modules);
  const note = await source('notes', 'save', { target: null, changes: { title: '已导出', attachments: ['AP8='] } });
  await source('transfer', 'export', ['笔记']);
  await source('notes', 'save', { target: note, changes: { title: '新版', attachments: ['Ag=='] } });
  await f.closeLast();
  const child = fork(join(__dirname, 'fixtures/interrupted-export.cjs'), [directory]);
  const exited = once(child, 'exit');
  try {
    const [message] = await once(child, 'message', { signal: AbortSignal.timeout(10000) });
    assert.equal(message, '准备替换导出包');
  } finally {
    child.kill('SIGKILL');
    await exited;
  }
  const target = f.open('target', modules);
  await target('transfer', 'import');
  assert.deepEqual(await target('notes', 'get', {}), [note]);
});

test('已有资料时拒绝导入，包内后续记录无效时整次导入回滚', async t => {
  const { open, file, root } = fixture(t);
  const source = open('source');
  const saved = await source('settings', 'save', { address: '原设置' });
  await source('transfer', 'export');
  await assert.rejects(source('transfer', 'import'), /空资料目录/);
  assert.deepEqual(await source('settings', 'read'), [saved]);
  const target = open('target');
  const [header, record] = readFileSync(file, 'utf8').trimEnd().split('\n');
  const invalid = { ...JSON.parse(record), ref: 'settings:setting/无效引用' };
  writeFileSync(file, [header, record, JSON.stringify(invalid), '{"count":2}'].join('\n'));
  await assert.rejects(target('transfer', 'import'), /对象引用/);
  assert.deepEqual(await target('settings', 'read'), []);
  await source('transfer', 'export');
  writeFileSync(join(root, 'target', '已有附件'), '原文');
  await assert.rejects(target('transfer', 'import'), /空资料目录/);
});

test('跨多页导出后，缺少结束记录的包整体回滚，完整包可在同一目标重试', async t => {
  const { open, file } = fixture(t);
  const source = open('source');
  const expected = [];
  for (let i = 0; i < 35; i++) {
    const address = '设置\n' + i + '😀'.repeat(1300);
    expected.push(await source('settings', 'save', { address }));
  }
  await source('transfer', 'export');
  const complete = readFileSync(file, 'utf8');
  writeFileSync(file, complete.slice(0, complete.lastIndexOf('{"count":')));
  const target = open('target');
  await assert.rejects(target('transfer', 'import'), /导出包不完整/);
  assert.deepEqual(await target('settings', 'read'), []);
  writeFileSync(file, complete);
  await target('transfer', 'import');
  const byRef = (a, b) => a.$ref.localeCompare(b.$ref);
  assert.deepEqual((await target('settings', 'read')).sort(byRef), expected.sort(byRef));
  await assert.rejects(target('transfer', 'import'), /空资料目录/);
});

test('确认导入部分标记后整份替换非空资料目录，并保留目录外凭据', async t => {
  const { open, file, root } = fixture(t);
  const source = open('source');
  const copy = await source('settings', 'save', { address: '新地址', privateKey: '仅源端' });
  await source('transfer', 'export');
  const target = open('target');
  const old = await target('settings', 'save', { privateKey: '旧凭据', progress: 17 });
  const extra = join(root, 'target', '附件');
  mkdirSync(extra);
  writeFileSync(join(extra, '旧文件'), '旧附件');
  const credential = join(root, '系统凭据');
  writeFileSync(credential, '目录外凭据');
  await assert.rejects(target('transfer', 'import', { replace: 'true' }));
  assert.deepEqual(await target('settings', 'read'), [old]);
  const original = readFileSync(file, 'utf8');
  for (const [from, to, expected] of [
    ['新地址', '坏地址', /完整性/],
    ['"product":"example"', '"product":"other"', /产品/],
    ['"dataVersion":1', '"dataVersion":99', /资料版本/],
  ]) {
    writeFileSync(file, original.replace(from, to));
    await assert.rejects(target('transfer', 'import', { replace: true }), expected);
    assert.deepEqual(await target('settings', 'read'), [old]);
    assert.equal(readFileSync(join(extra, '旧文件'), 'utf8'), '旧附件');
  }
  const brokenText = Buffer.from(original);
  brokenText[brokenText.indexOf(Buffer.from('新地址'))] = 0xff;
  writeFileSync(file, brokenText);
  await assert.rejects(target('transfer', 'import', { replace: true }), { message: /导出包/, status: 400, outcome: 'rejected' });
  assert.deepEqual(await target('settings', 'read'), [old]);
  writeFileSync(file, original);
  await target('transfer', 'import', { replace: true });
  assert.deepEqual(await target('settings', 'read'), [{ ...copy, privateKey: '' }]);
  assert.equal(existsSync(extra), false);
  assert.equal(readFileSync(credential, 'utf8'), '目录外凭据');
});

test('资料目录内仍有产品页面时，整份替换会停止并保留当前入口', async t => {
  const { open, root } = fixture(t);
  const source = open('source');
  await source('transfer', 'export');
  const page = join(root, 'target', 'public');
  mkdirSync(page, { recursive: true });
  writeFileSync(join(page, 'index.html'), '<h1>笔记</h1>');
  const target = open('target', undefined, page);
  await assert.rejects(target('transfer', 'import', { replace: true }), /产品页面/);
  assert.equal(readFileSync(join(page, 'index.html'), 'utf8'), '<h1>笔记</h1>');
});

test('未启用预览的普通导出和空目录导入仍向访客开放，整份替换须单独授权', async t => {
  const { open } = fixture(t);
  const source = open('source');
  const incoming = await source('settings', 'save', { address: '导出内容' });
  assert.equal(await source('transfer', 'export', null, 'guest'), 1);
  const target = open('target', undefined, undefined, {});
  assert.equal(await target('transfer', 'import', null, 'guest'), 1);
  const saved = await target('settings', 'save', { address: '保留资料' });
  for (const entry of ['guest', 'local']) {
    await assert.rejects(target('transfer', 'import', { replace: true }, entry), { status: 403, outcome: 'rejected' });
    await assert.rejects(target('transfer', 'import', null, entry), { status: 409 });
  }
  assert.deepEqual(new Set(await target('settings', 'read')), new Set([incoming, saved]));
  const granted = open('granted', undefined, undefined, { transfer: { import: 'local' } });
  const original = await granted('settings', 'save', { address: '原内容' });
  await assert.rejects(granted('transfer', 'import', { replace: true }, 'guest'), { status: 403 });
  assert.deepEqual(await granted('settings', 'read'), [original]);
  assert.equal(await granted('transfer', 'import', { replace: true }), 1);
  assert.deepEqual(await granted('settings', 'read'), [incoming]);
});
