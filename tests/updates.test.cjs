const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { once } = require('node:events');
const { mkdir, mkdtemp, readFile, realpath, rm, symlink } = require('node:fs/promises');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { electron, runHostFixture } = require('./fixtures/run-host.cjs');
const { openProduct } = require('../src/packages/core');
const { createUpdatesModule, githubReleases, manifestSource } = require('../src/packages/updates');

const content = Buffer.from('新版程序');
const windows = process.platform === 'win32';

function item(version, runtime = 'server') {
  const product = 'notes';
  const platform = windows ? 'windows' : 'ubuntu';
  const arch = process.arch;
  const format = windows ? 'zip' : 'tar.gz';
  const file = [product, version, runtime, platform, arch].join('-') + '.' + format;
  return {
    product, version, platform, runtime, arch, format, file,
    sha256: createHash('sha256').update(content).digest('hex'), noyauVersion: '0.1.0',
    ...(runtime === 'desktop' ? { electronVersion: '40.0.0' } : { nodeVersion: '24.16.0' }),
  };
}

async function source(t, releases = [item('1.10.0')]) {
  const root = await mkdtemp(join(tmpdir(), 'noyau-updates-'));
  const feed = { root, releases, send: response => response.end(content) };
  const server = createServer((request, response) => {
    if (request.url === '/manifest.json') response.end(JSON.stringify(feed.releases));
    else feed.send(response, request.url);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await feed.close?.();
    server.close();
    server.closeAllConnections();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  feed.url = 'http://127.0.0.1:' + server.address().port + '/manifest.json';
  return feed;
}

function open(t, feed, options = {}) {
  const updates = createUpdatesModule({
    product: 'notes', version: '1.2.0', directory: join(feed.root, 'downloads'),
    source: manifestSource(feed.url), ...options,
  });
  const session = openProduct({
    page: join(__dirname, 'fixtures/management-page'),
    modules: [updates],
    managementAccess: { updates: { check: 'local', download: 'local', status: 'local' } },
  }, join(feed.root, 'data'));
  session.startBackground();
  feed.close = () => session.close();
  const post = (name, entry = 'local', input = null) => session.handle(new Request('http://localhost/api/modules/updates/' + name, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
  }), entry);
  async function call(name) {
    const response = await post(name);
    assert.equal(response.status, 200);
    return (await response.json()).data;
  }
  return { post, call, updates };
}

test('后台检查按目标筛选更高稳定版，访客不能越权检查、下载或读取进度', async t => {
  const feed = await source(t, [item('1.1.0'), item('1.10.0'), item('1.9.0'), item('2.0.0-rc.1'), item('4.0.0', 'desktop')]);
  const { post, call } = open(t, feed);
  for (const name of ['status', 'check', 'download']) assert.equal((await post(name, 'guest')).status, 403);
  assert.equal((await call('status')).status, 'idle');
  assert.deepEqual(await call('check'), { status: 'available', version: '1.10.0' });
  assert.equal((await post('download', 'guest')).status, 403);
  assert.equal((await call('status')).status, 'available');
  feed.releases = [item('1.2.0+build'), item('1.1.0'), item('2.0.0-rc.1')];
  assert.equal((await call('check')).status, 'current');
});

test('只有不匹配的清单时说明失败原因，页面不能用自选文件覆盖目标', async t => {
  const feed = await source(t);
  const { call, post } = open(t, feed);
  for (const bad of [
    { product: 'other' }, { runtime: 'desktop' }, { platform: 'other' }, { arch: 'other' }, { format: 'exe' },
    { file: '../other.zip' }, { sha256: '' }, { version: 'not-a-version' },
  ]) {
    feed.releases = [{ ...item('3.0.0'), ...bad }];
    const result = await call('check');
    assert.equal(result.status, 'failed');
    assert.match(result.reason, /匹配|清单/);
    assert.equal((await post('download', 'local', { item: item('3.0.0'), url: feed.url })).status, 400);
  }
});

async function waitStatus(call, until) {
  const signal = AbortSignal.timeout(5000);
  while (true) {
    const result = await call('status');
    if (until(result)) return result;
    await delay(5, undefined, { signal });
  }
}

test('后台下载时可读进度，校验完成后向既有更新流程交付选中的清单与文件', async t => {
  const latest = item('1.10.0');
  const feed = await source(t, [item('1.3.0'), latest]);
  const { call, post, updates } = open(t, feed);
  const finish = Promise.withResolvers();
  feed.send = (response, url) => {
    if (url !== '/' + latest.file) return response.writeHead(404).end();
    response.writeHead(200, { 'Content-Length': content.length });
    response.write(content.subarray(0, 2));
    finish.promise.then(() => response.end(content.subarray(2)));
  };
  await call('check');
  assert.equal((await post('download', 'local', { folder: feed.root })).status, 400);
  assert.equal((await call('download')).status, 'downloading');
  try {
    const progress = await waitStatus(call, result => result.received > 0);
    assert.equal(progress.received, 2);
    assert.equal(progress.total, content.length);
    assert.equal((await call('download')).received, 2);
    assert.equal((await call('check')).status, 'downloading');
    assert.equal(updates.downloaded(), undefined);
  } finally { finish.resolve(); }
  const done = await waitStatus(call, result => result.status !== 'downloading');
  assert.equal(done.status, 'ready');
  assert.equal(done.received, content.length);
  assert.equal(done.canUpdateInPlace, false);
  assert.deepEqual(JSON.parse(await readFile(done.manifest, 'utf8')), [latest]);
  const { folder, item: downloaded } = updates.downloaded();
  assert.deepEqual(downloaded, latest);
  assert.equal(done.manifest, join(folder, 'manifest.json'));
  assert.deepEqual(await readFile(join(folder, latest.file)), content);
});

test('连接中断或 SHA-256 校验失败不交付损坏的文件，原版本仍能重试', async t => {
  const feed = await source(t);
  const { updates, call } = open(t, feed);
  await call('check');
  for (const [send, error] of [
    [response => {
      response.writeHead(200, { 'Content-Length': content.length, Connection: 'close' });
      response.end('abc');
    }, /中断/],
    [response => response.end('错误的内容'), /SHA-256/],
  ]) {
    feed.send = send;
    await call('download');
    const result = await waitStatus(call, result => result.status !== 'downloading');
    assert.equal(result.status, 'failed');
    assert.match(result.reason, error);
    assert.equal(result.manifest, undefined);
    assert.equal(updates.downloaded(), undefined);
  }
  feed.send = response => response.end(content);
  await call('download');
  assert.equal((await waitStatus(call, result => result.status !== 'downloading')).status, 'ready');
});

test('下载目录不能位于程序或资料目录内，包括通过别名访问不存在的子目录', async t => {
  for (const base of ['data', 'program']) {
    const feed = await source(t);
    const programDirectory = join(feed.root, 'program');
    await mkdir(programDirectory);
    const alias = join(feed.root, 'alias');
    const { call, updates } = open(t, feed, { programDirectory, directory: join(alias, 'child', 'cache') });
    await symlink(join(feed.root, base), alias, 'junction');
    await call('check');
    await call('download');
    const result = await waitStatus(call, result => result.status !== 'downloading');
    assert.equal(result.status, 'failed');
    assert.match(result.reason, /程序和资料目录/);
    assert.equal(result.reason.includes(feed.root), false);
    assert.equal(updates.downloaded(), undefined);
    await assert.rejects(realpath(join(alias, 'child')), { code: 'ENOENT' });
  }
});

test('GitHub Releases 只使用正式发布中配对的清单和附件，定时检查不依赖页面', async t => {
  const latest = item('2.0.0');
  const feed = await source(t, [item('3.0.0'), latest]);
  const api = new URL(feed.url).origin;
  function release(id) {
    return {
      draft: false, prerelease: false,
      assets: [
        { name: 'manifest.json', browser_download_url: api + '/' + id + '.json' },
        { name: latest.file, browser_download_url: api + '/download' },
        { name: item('3.0.0').file, browser_download_url: api + '/other' },
      ],
    };
  }
  const stable = release('stable');
  stable.assets.pop();
  feed.send = (response, url) => {
    if (url.split('?')[0] === '/repos/rain/notes/releases') {
      response.end(JSON.stringify([stable, { ...release('beta'), prerelease: true }, { ...release('draft'), draft: true }]));
    } else if (url.endsWith('.json')) response.end(JSON.stringify(feed.releases));
    else if (url === '/download') response.end(content);
    else response.writeHead(404).end();
  };
  const { call } = open(t, feed, { source: githubReleases('rain/notes', api), intervalMs: 50 });
  const first = await waitStatus(call, result => result.status === 'available');
  assert.equal(first.version, '2.0.0');
  await call('download');
  const done = await waitStatus(call, result => result.status === 'ready');
  await delay(120);
  assert.deepEqual(await call('status'), done);
});

test('更新源仅接受 HTTPS 或本机 HTTP，失败时不把地址、令牌和内部错误返回给页面', async t => {
  assert.throws(() => manifestSource('http://example.org/release.json'), /HTTPS/);
  assert.throws(() => githubReleases('rain/notes', 'http://example.org'), /HTTPS/);
  const feed = await source(t);
  const { call, updates } = open(t, feed, {
    async source() {
      return [{ item: item('1.10.0'), url: 'data:text/plain;base64,' + content.toString('base64') }];
    },
  });
  await call('check');
  await call('download');
  const done = await waitStatus(call, result => result.status !== 'downloading');
  assert.equal(done.status, 'failed');
  assert.doesNotMatch(done.reason, /base64|text\/plain/);
  assert.equal(updates.downloaded(), undefined);
});

test('同一产品依次在真实桌面 App 和独立 Server 检查与下载，出错或下载完成都不切换运行中的程序', async t => {
  const feed = await source(t);
  const releases = ['desktop', 'server'].flatMap(runtime =>
    ['1.1.0', '1.10.0', '2.0.0-rc.1'].map(version => item(version, runtime)));
  feed.send = (response, url) => {
    const [, sample, file] = url.split('/');
    if (file === 'manifest.json') {
      const manifest = sample === 'mismatch' ? releases.map(entry => ({ ...entry, arch: 'other' })) : releases;
      response.end(JSON.stringify(manifest));
    } else if (sample === 'broken') {
      response.writeHead(200, { 'Content-Length': content.length, Connection: 'close' });
      response.end('abc');
    } else response.end(sample === 'valid' ? content : '错误的内容');
  };
  for (const [host, runtime] of [[electron, 'desktop'], [process.execPath, 'server']]) {
    const result = await runHostFixture(host, 'update-host.cjs', [feed.root, new URL(feed.url).origin]);
    for (const { running } of Object.values(result)) assert.equal(running, '1.2.0');
    assert.equal(result.mismatch.checked.status, 'failed');
    assert.match(result.broken.status.reason, /中断/);
    assert.match(result.corrupted.status.reason, /SHA-256/);
    assert.deepEqual(result.valid.checked, { status: 'available', version: '1.10.0' });
    assert.equal(result.valid.status.status, 'ready');
    assert.deepEqual(JSON.parse(await readFile(result.valid.status.manifest, 'utf8')), [item('1.10.0', runtime)]);
  }
});

test('重新检查后不再交付旧选择，更新源报错时仅返回可公开的原因', async t => {
  const feed = await source(t);
  let active = true;
  const { updates, call } = open(t, feed, {
    async source(signal) {
      if (!active) throw new Error('private-token=' + feed.root);
      return manifestSource(feed.url)(signal);
    },
  });
  await call('check');
  await call('download');
  await waitStatus(call, result => result.status === 'ready');
  active = false;
  const failure = await call('check');
  assert.equal(failure.status, 'failed');
  assert.equal(failure.reason.includes('private-token'), false);
  assert.equal(failure.reason.includes(feed.root), false);
  assert.equal(updates.downloaded(), undefined);
});

test('创建模块时拒绝当前运行端不支持的包格式', () => {
  assert.throws(() => createUpdatesModule({
    product: 'notes', version: '1.0.0', directory: tmpdir(), format: 'exe',
    source: manifestSource('https://example.org/manifest.json'),
  }), /格式/);
});
