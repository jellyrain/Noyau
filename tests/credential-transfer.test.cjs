const assert = require('node:assert/strict');
const { createHash, randomBytes } = require('node:crypto');
const { mkdtemp, readFile, rm, symlink, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { createServer } = require('node:http');
const { openProduct } = require('../src/packages/core');
const { serve } = require('../src/packages/server');
const { electron, runHostFixture } = require('./fixtures/run-host.cjs');
const { migrationProduct } = require('./fixtures/credential-transfer.cjs');

const passphrase = '迁移到新设备';
const selection = { credentials: ['bot'], passphrase };
const access = { exportCredentials: 'local', import: 'local' };

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'noyau-migrate-credentials-'));
  const file = join(root, 'settings.export');
  const sessions = [];
  const received = [];
  const receiver = createServer((request, response) => {
    received.push(request.headers.authorization);
    request.resume();
    response.end();
  });
  await new Promise(resolve => receiver.listen(0, '127.0.0.1', resolve));
  t.after(() => receiver.close());
  const address = 'http://127.0.0.1:' + receiver.address().port;
  t.after(async () => {
    for (const session of sessions) await session.close();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  function local(name) {
    const key = randomBytes(32);
    return { directory: join(root, name + '-vault'), key: () => key };
  }
  function open(name, grants = access, vault = local(name), external, transfer) {
    const product = migrationProduct(file, vault, address, external, grants, transfer);
    const session = openProduct(product, join(root, name));
    sessions.push(session);
    return async (path, input = null, entry = 'local') => {
      const response = await session.handle(new Request('http://product/api/modules/' + path, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
      }), entry);
      if (!response.ok) throw Object.assign(new Error(await response.text()), { status: response.status });
      return (await response.json()).data;
    };
  }
  return { root, file, local, open, received, address, closeLast: () => sessions.pop().close() };
}

test('带凭据导出和整份恢复逐项授权，普通访客导出只能带走引用', async t => {
  const { open, file } = await setup(t);
  const call = open('source', { exportCredentials: 'local' });
  await call('credentials/set', { ref: 'bot', value: 'private-source' });
  await call('credentials/set', { ref: 'blocked', value: 'private-blocked' });
  const choices = await call('credentials/list');
  assert.deepEqual(choices.filter(item => item.exportable).map(item => item.ref), ['bot']);
  assert.doesNotMatch(JSON.stringify(choices), /private/);
  assert.equal(await call('transfer/export', null, 'guest'), 2);
  const plain = await readFile(file, 'utf8');
  assert.match(plain, /bot/);
  assert.doesNotMatch(plain, /private/);
  await assert.rejects(call('transfer/export', selection, 'guest'), { status: 400 });
  await assert.rejects(call('transfer/exportCredentials', selection, 'guest'), { status: 403 });
  await assert.rejects(call('transfer/import', { replace: true }), { status: 403 });
  const target = open('target', { import: 'guest' });
  await assert.rejects(target('transfer/exportCredentials', selection), { status: 403 });
  assert.equal(await target('transfer/import', null, 'guest'), 2);
  assert.equal((await target('credentials/status', { ref: 'bot' })).available, false);
});

test('只可勾选已登记且允许迁移的本机凭据，缺少口令或当前不可导出时保留原包', async t => {
  const { open, file } = await setup(t);
  const call = open('source', access, undefined, ref => ref === 'remote' ? 'private-external' : undefined);
  for (const ref of ['bot', 'blocked', 'remote']) {
    await call('credentials/set', { ref, value: 'private-' + ref });
  }
  await call('credentials/remove', { ref: 'remote' });
  assert.equal((await call('credentials/status', { ref: 'remote' })).source, 'external');
  assert.equal(await call('transfer/exportCredentials', selection), 3);
  const bytes = await readFile(file);
  for (const secret of ['private', passphrase]) assert.ok(!bytes.includes(Buffer.from(secret)));
  for (const bad of [undefined, '', '   ']) {
    await assert.rejects(call('transfer/exportCredentials', { ...selection, passphrase: bad }), /口令/);
  }
  for (const credentials of [[], ['bot', 'blocked'], ['remote'], ['missing'], ['bot', 'bot']]) {
    await assert.rejects(call('transfer/exportCredentials', { ...selection, credentials }), /凭据/);
  }
  await call('credentials/remove', { ref: 'bot' });
  await assert.rejects(call('transfer/exportCredentials', selection), /凭据/);
  assert.deepEqual(await readFile(file), bytes);
});

test('桌面 App 和独立 Server 双向恢复选中的凭据，外部引用按目标端来源重新连接', async t => {
  const { root, file, local, received, address } = await setup(t);
  async function desktop(mode) {
    const key = join(root, mode + '-key');
    await writeFile(key, randomBytes(32), { mode: 0o600 });
    return runHostFixture(electron, 'credential-transfer-desktop.cjs', [
      mode, join(root, mode), local(mode).directory, key, file, address,
    ]);
  }
  assert.deepEqual(await desktop('export'), { count: 3 });
  const product = migrationProduct(file, local('server'), address, ref => ref === 'remote' ? 'external-server' : undefined, access);
  const server = await serve(product, join(root, 'server'), 0);
  async function call(path, input) {
    const response = await fetch(server.url + '/api/modules/' + path, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
    });
    if (!response.ok) assert.fail(await response.text());
    return (await response.json()).data;
  }
  try {
    assert.equal(await call('transfer/import', { passphrase }), 3);
    const sent = await call('push/send', { channel: 'example', target: '群 A', message: '从桌面恢复' });
    assert.equal(sent.result.status, 'accepted');
    assert.match((await call('credentials/status', { ref: 'spare' })).reason, /重新授权/);
    assert.equal((await call('credentials/status', { ref: 'remote' })).source, 'external');
    await call('credentials/set', { ref: 'bot', value: 'server-bot' });
    assert.equal(await call('transfer/exportCredentials', selection), 3);
  } finally { await server.close(); }
  assert.deepEqual(await desktop('import'), { count: 3, status: 'accepted' });
  assert.deepEqual(received, ['Bearer desktop-bot', 'Bearer server-bot']);
});

test('口令错误、包损坏或目标密钥不可用时保留旧资料和凭据，重试成功后一起切换', async t => {
  const { open, file, local, received } = await setup(t);
  const source = open('source');
  await source('credentials/set', { ref: 'bot', value: 'new-bot' });
  await source('credentials/set', { ref: 'new', value: 'not-selected' });
  await source('transfer/exportCredentials', selection);
  const intact = await readFile(file);
  const damaged = Buffer.from(intact);
  damaged[damaged.length - 1] ^= 1;
  const vault = local('target');
  let key = vault.key();
  const target = open('target', access, { ...vault, key: () => key });
  await target('credentials/set', { ref: 'bot', value: 'old-bot' });
  await target('credentials/set', { ref: 'old', value: 'old' });
  const restore = { passphrase, replace: true };
  await assert.rejects(target('transfer/import', { passphrase }), { status: 409 });
  await assert.rejects(target('transfer/import', { ...restore, passphrase: '错误' }), /口令/);
  await writeFile(file, damaged);
  await assert.rejects(target('transfer/import', restore), /损坏/);
  const header = JSON.stringify({
    product: 'notify', format: 3, dataVersion: 1, credentials: [{ ref: 'bot', value: 'plain' }],
  }) + '\n';
  await writeFile(file, header + JSON.stringify({ count: 0, sha256: createHash('sha256').update(header).digest('hex') }) + '\n');
  await assert.rejects(target('transfer/import', restore), /加密/);
  await writeFile(file, intact);
  key = randomBytes(32);
  await assert.rejects(target('transfer/import', restore), /重新授权/);
  key = vault.key();
  const refs = async () => (await target('credentials/list')).map(row => row.ref).sort();
  const send = () => target('push/send', { channel: 'example', target: '群 A', message: '核对凭据' });
  assert.deepEqual(await refs(), ['bot', 'old']);
  await send();
  await target('transfer/import', restore);
  assert.deepEqual(await refs(), ['bot', 'new']);
  await send();
  assert.deepEqual(received, ['Bearer old-bot', 'Bearer new-bot']);
});

test('替换中强退，接管时读回的资料与发送使用的凭据来自同一版本', async t => {
  const { root, file, local, open, closeLast, received } = await setup(t);
  const source = open('source');
  await source('credentials/set', { ref: 'bot', value: 'new-bot' });
  await source('credentials/set', { ref: 'new', value: 'not-selected' });
  await source('transfer/exportCredentials', selection);
  for (const [phase, expected] of [['读取目标密钥', 'old'], ['移除旧资料', 'new']]) {
    const data = join(root, phase);
    const vault = local(phase);
    const key = join(root, phase + '.key');
    await writeFile(key, vault.key(), { mode: 0o600 });
    const target = open(phase, access, vault);
    await target('credentials/set', { ref: 'bot', value: 'old-bot' });
    await target('credentials/set', { ref: 'old', value: 'old' });
    await writeFile(join(data, 'old.txt'), 'old');
    await closeLast();
    const alias = join(root, phase + '-alias');
    await symlink(data, alias, 'junction');
    const stopped = await runHostFixture(process.execPath, 'interrupted-credential-transfer.cjs',
      [phase, file, alias, vault.directory, key], true);
    assert.deepEqual(stopped, { phase });
    const recovered = open(phase, access, vault);
    assert.deepEqual((await recovered('credentials/list')).map(row => row.ref).sort(), ['bot', expected]);
    await recovered('push/send', { channel: 'example', target: '群 A', message: '接管' });
    assert.equal(received.at(-1), 'Bearer ' + expected + '-bot');
  }
});

test('目标库只有未选中的凭据时也核对目标密钥，旧产品无法导入带凭据的包', async t => {
  const { open, local, root, file } = await setup(t);
  const source = open('source');
  await source('credentials/set', { ref: 'bot', value: 'new-bot' });
  await source('transfer/exportCredentials', { ...selection, tags: [] });
  const { createTransferModule } = require('../src/packages/transfer');
  const plain = openProduct({
    managementAccess: { transfer: { import: 'local' } },
    page: join(__dirname, 'fixtures/management-page'),
    modules: [createTransferModule({ file, product: 'notify', fields: {}, defaultTags: [] })],
  }, join(root, 'plain'));
  try {
    const response = await plain.handle(new Request('http://product/api/modules/transfer/import', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passphrase, replace: true }),
    }), 'local');
    assert.equal(response.status, 400);
  } finally { await plain.close(); }
  const vault = local('target');
  let key = vault.key();
  const target = open('target', access, { ...vault, key: () => key });
  await target('credentials/set', { ref: 'spare', value: 'old-spare' });
  key = randomBytes(32);
  await assert.rejects(target('transfer/import', { passphrase, replace: true }), /重新授权/);
  key = vault.key();
  assert.deepEqual((await target('credentials/list')).map(row => row.ref), ['spare']);
  await target('transfer/import', { passphrase, replace: true });
  assert.deepEqual((await target('credentials/list')).map(row => row.ref), ['bot']);
  assert.equal((await target('credentials/status', { ref: 'spare' })).available, true);
});

test('预览只区分可迁移凭据和引用，取消、口令错误或本机凭据变更后旧授权仍可用', async t => {
  const { open, received } = await setup(t);
  const source = open('source');
  await source('credentials/set', { ref: 'bot', value: 'private-new' });
  await source('credentials/set', { ref: 'spare', value: 'private-hidden' });
  await source('transfer/exportCredentials', selection);
  const grants = { preview: 'local', cancelImport: 'local', import: 'local' };
  const target = open('target', grants, undefined, undefined, { confirmImport: true });
  await target('credentials/set', { ref: 'bot', value: 'private-old' });
  const send = () => target('push/send', { channel: 'example', target: '群', message: '检查授权' });
  const preview = () => target('transfer/preview', { passphrase });
  await assert.rejects(target('transfer/preview', { passphrase }, 'guest'), { status: 403 });
  await assert.rejects(target('transfer/import', { replace: true, passphrase }), { status: 409 });
  const first = await preview();
  assert.equal(first.encrypted, true);
  assert.deepEqual(first.credentials, { included: ['bot'], referencesOnly: ['spare'] });
  assert.doesNotMatch(JSON.stringify(first), /private|迁移到新设备/);
  const confirmation = { token: first.token, passphrase };
  await assert.rejects(target('transfer/import', confirmation, 'guest'), { status: 403 });
  await assert.rejects(target('transfer/cancelImport', confirmation, 'guest'), { status: 403 });
  await target('transfer/cancelImport', { token: first.token });
  await assert.rejects(target('transfer/import', confirmation), { status: 409 });
  await send();
  const wrong = await preview();
  await assert.rejects(target('transfer/import', { token: wrong.token, passphrase: '错误' }), /口令/);
  await send();
  const stale = await preview();
  await target('credentials/set', { ref: 'bot', value: 'private-later' });
  await assert.rejects(target('transfer/import', { token: stale.token, passphrase }), /重新预览/);
  await send();
  const { token } = await preview();
  await target('transfer/import', { token, passphrase });
  await send();
  assert.deepEqual(received, ['Bearer private-old', 'Bearer private-old', 'Bearer private-later', 'Bearer private-new']);
});

test('跨版本恢复加密包只转换凭据引用，确认后使用迁移的本机凭据', async t => {
  const { open, received } = await setup(t);
  const source = open('source');
  await source('credentials/set', { ref: 'bot', value: 'private-new' });
  await source('transfer/exportCredentials', selection);
  const step = {
    required: { 'credentials:credential': ['ref'] },
    convert(records) {
      assert.doesNotMatch(JSON.stringify(records), /private-new/);
      return records;
    },
  };
  const target = open('target', { preview: 'local', import: 'local' }, undefined, undefined, {
    confirmImport: true, dataVersion: 2, conversion: { steps: { 1: step }, previewFields: {} },
  });
  await target('credentials/set', { ref: 'bot', value: 'private-old' });
  const preview = await target('transfer/preview', { passphrase });
  assert.deepEqual(preview.credentials, { included: ['bot'], referencesOnly: [] });
  assert.doesNotMatch(JSON.stringify(preview), /private/);
  const send = () => target('push/send', { channel: 'example', target: '群', message: '检查授权' });
  await assert.rejects(target('transfer/import', { token: preview.token, passphrase: '错误' }), /口令/);
  await send();
  const { token } = await target('transfer/preview', { passphrase });
  assert.equal(await target('transfer/import', { token, passphrase }), 1);
  await send();
  assert.deepEqual(received, ['Bearer private-old', 'Bearer private-new']);
});

test('加密包含非法凭据引用或孤立代理项时，预览与直接导入都拒绝且不暴露内容', async t => {
  const { open, root, file } = await setup(t);
  const { createTransferModule } = require('../src/packages/transfer');
  let entry;
  const source = await serve({
    page: join(__dirname, 'fixtures/management-page'),
    managementAccess: { transfer: { exportCredentials: 'local' } },
    modules: [
      { id: 'credentials', operations: {}, async exportCredentials() { return [entry]; } },
      createTransferModule({ product: 'notify', credentials: true, file, defaultTags: [], fields: {} }),
    ],
  }, join(root, 'source'), 0);
  const preview = open('preview', { preview: 'local' }, undefined, undefined, { confirmImport: true });
  const direct = open('direct', { import: 'local' });
  try {
    for (entry of [
      { ref: 'bot\u0000ref', value: 'secret' },
      { ref: 'bot\uD800', value: 'secret' },
      { ref: 'bot', value: 'secret\uDC00' },
    ]) {
      const response = await fetch(source.url + '/api/modules/transfer/exportCredentials', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(selection),
      });
      assert.equal(response.status, 200);
      for (const [target, operation] of [[preview, 'preview'], [direct, 'import']]) {
        await assert.rejects(target('transfer/' + operation, { passphrase }), error => {
          assert.equal(error.status, 400);
          assert.match(error.message, /凭据/);
          assert.doesNotMatch(error.message, /secret/);
          return true;
        });
        assert.deepEqual(await target('credentials/list'), []);
      }
    }
  } finally { await source.close(); }
});
