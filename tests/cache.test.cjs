const assert = require('node:assert/strict');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');
const { createServer } = require('node:http');
const { once } = require('node:events');
const test = require('node:test');
const { createCacheModule } = require('../src/packages/cache');
const { openProduct } = require('../src/packages/core');
const { createPhotoProduct } = require('../src/examples/photos/index.cjs');

async function dataDirectory(t) {
  const directory = await mkdtemp(join(tmpdir(), 'noyau-cache-'));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  return directory;
}

function start(directory, categories, build = key => Buffer.from(key), read = bytes => Buffer.from(bytes).toString()) {
  const product = createPhotoProduct();
  const cache = createCacheModule(categories);
  product.managementAccess = { cache: { stats: 'local', clear: 'local', setCapacity: 'local' } };
  product.modules.push(cache, {
    id: 'images',
    operations: {},
    actions: {
      read({ category, key }, context) {
        return cache.withFile(context, category, key, () => build(key), read);
      },
    },
  });
  const session = openProduct(product, directory);
  async function call(id, name, input = null) {
    const response = await session.handle(new Request('noyau://product/api/modules/' + id + '/' + name, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
    }), 'local');
    if (!response.ok) throw new Error(await response.text());
    return (await response.json()).data;
  }
  return { call, read: (category, key) => call('images', 'read', { category, key }), close: session.close };
}

test('按声明类别统计和清理，移除声明后仍保留对应文件、原件和无关资料', async t => {
  const directory = await dataDirectory(t);
  const path = join(directory, 'thumbnail.jpg');
  await writeFile(path, '用户文件');
  const first = start(directory, ['thumbnail', 'preview']);
  let ref;
  try {
    ref = await first.call('attachments', 'save', { content: 'YWJj' });
    await first.read('thumbnail', 'A');
    await first.read('preview', 'ABC');
    assert.deepEqual((await first.call('cache', 'stats')).categories, [
      { category: 'thumbnail', files: 1, bytes: 1 },
      { category: 'preview', files: 1, bytes: 3 },
    ]);
    await assert.rejects(first.read('original', 'A'), /类别/);
    await assert.rejects(first.call('cache', 'clear', { category: '../original' }), /类别/);
    await first.call('cache', 'clear', { category: 'thumbnail' });
    assert.equal((await first.call('cache', 'stats')).bytes, 3);
  } finally { await first.close(); }
  const second = start(directory, ['thumbnail']);
  try {
    assert.equal((await second.call('cache', 'clear')).bytes, 0);
    assert.equal(await second.call('attachments', 'read', { ref }), 'YWJj');
    assert.equal(await readFile(path, 'utf8'), '用户文件');
  } finally { await second.close(); }
  const third = start(directory, ['preview'], () => { throw new Error('离线'); });
  try { assert.equal(await third.read('preview', 'ABC'), 'ABC'); }
  finally { await third.close(); }
});

test('缩小容量时优先淘汰最近较少使用的文件，接管后仍按设置自动清理', async t => {
  const directory = await dataDirectory(t);
  const first = start(directory, ['small', 'large']);
  try {
    await first.read('large', 'A');
    await first.read('small', 'B');
    await first.read('large', 'A');
    const result = await first.call('cache', 'setCapacity', { bytes: 1 });
    assert.deepEqual(result.categories, [
      { category: 'small', files: 0, bytes: 0 },
      { category: 'large', files: 1, bytes: 1 },
    ]);
    await assert.rejects(first.call('cache', 'setCapacity', { bytes: -1 }), /容量/);
  } finally { await first.close(); }
  const second = start(directory, ['small', 'large'], () => Buffer.from('C'));
  try {
    assert.equal((await second.call('cache', 'stats')).capacity, 1);
    assert.equal(await second.read('large', 'A'), 'A');
    assert.equal(await second.read('small', 'B'), 'C');
    assert.equal((await second.call('cache', 'stats')).bytes, 1);
    assert.equal(await second.read('large', 'A'), 'C');
  } finally { await second.close(); }
});

test('并发读取共享同一次下载，下载失败后原件仍可读，下次请求可重新下载', async t => {
  let online = false;
  const origin = createServer((_, response) => {
    if (!online) response.writeHead(503);
    response.end(randomUUID());
  });
  origin.listen(0, '127.0.0.1');
  t.after(() => origin.close());
  await once(origin, 'listening');
  const directory = await dataDirectory(t);
  const host = start(directory, ['preview'], async () => {
    const response = await fetch('http://127.0.0.1:' + origin.address().port);
    if (!response.ok) throw new Error('下载失败');
    return new Uint8Array(await response.arrayBuffer());
  });
  try {
    const ref = await host.call('attachments', 'save', { content: 'YWJj' });
    const read = () => host.read('preview', ref);
    await assert.rejects(read(), /下载失败/);
    assert.equal((await host.call('cache', 'stats')).bytes, 0);
    assert.equal(await host.call('attachments', 'read', { ref }), 'YWJj');
    online = true;
    const [a, b] = await Promise.all([read(), read()]);
    assert.match(a, /^[a-f0-9-]{36}$/);
    assert.equal(b, a);
    assert.equal((await host.call('cache', 'stats')).bytes, 36);
  } finally { await host.close(); }
});

test('手动清理和容量淘汰都保护读取中的文件，最后一位读取方释放后可清理', async t => {
  const directory = await dataDirectory(t);
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  const ready = Promise.withResolvers();
  const waiting = [first, second];
  const host = start(directory, ['thumbnail'], undefined, async bytes => {
    const waiter = waiting.shift();
    if (!waiting.length) ready.resolve();
    await waiter?.promise;
    return Buffer.from(bytes).toString();
  });
  const a = host.read('thumbnail', 'photo');
  const b = host.read('thumbnail', 'photo');
  try {
    await ready.promise;
    const clear = () => host.call('cache', 'clear');
    assert.equal((await clear()).bytes, 5);
    first.resolve();
    assert.equal(await a, 'photo');
    assert.equal((await host.call('cache', 'setCapacity', { bytes: 0 })).bytes, 5);
    assert.equal((await clear()).bytes, 5);
    second.resolve();
    assert.equal(await b, 'photo');
    assert.equal((await host.call('cache', 'stats')).bytes, 0);
    await host.call('cache', 'setCapacity', { bytes: null });
    await host.read('thumbnail', 'photo');
    assert.equal((await clear()).bytes, 0);
  } finally {
    first.resolve();
    second.resolve();
    await host.close();
  }
});

test('空目录中查看和清理缓存不影响随后导入，访客不能直接管理缓存', async t => {
  const directory = await dataDirectory(t);
  const product = createPhotoProduct();
  product.managementAccess = { cache: { stats: 'local', clear: 'local' } };
  product.modules.push(createCacheModule(['thumbnail']), {
    id: 'backup', operations: { restore(_, _use, snapshot) { snapshot.restoreIntoEmpty(); } },
  });
  const session = openProduct(product, directory);
  const post = (path, entry) => session.handle(new Request('noyau://product/api/modules/' + path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: 'null',
  }), entry);
  try {
    for (const operation of ['stats', 'clear']) {
      assert.equal((await post('cache/' + operation, 'guest')).status, 403);
      assert.equal((await post('cache/' + operation, 'local')).status, 200);
    }
    assert.equal((await post('cache/setCapacity', 'local')).status, 403);
    assert.equal((await post('backup/restore', 'local')).status, 200);
  } finally { await session.close(); }
});
