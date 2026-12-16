const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { electron, runHostFixture } = require('./fixtures/run-host.cjs');

test('Server 按条件分页和标记已读，桌面 App 接管后按相同条件删除，总数与命中范围一致', async t => {
  const root = mkdtempSync(join(tmpdir(), 'noyau-query-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const page = join(root, 'page');
  mkdirSync(page);
  writeFileSync(join(page, 'index.html'), '<!doctype html>');
  const run = (host, phase) => runHostFixture(host, 'query-handoff.cjs', [join(root, 'data'), page, phase]);

  const { pages, marked } = await run(process.execPath, 'mark');
  assert.deepEqual(pages, [
    { total: 23, times: [23, 22, 21, 20, 19, 18, 17, 16, 15, 14] },
    { total: 23, times: [13, 12, 11, 10, 9, 8, 7, 6, 5, 4] },
    { total: 23, times: [3, 2, 1] },
  ]);
  assert.equal(marked, 23);

  const result = await run(electron, 'clear');
  const untouched = [
    { time: 0, title: '长安十二时辰', read: false },
    { time: 10, title: '平安', read: false },
    { time: 24, title: '长安十二时辰', read: false },
  ];
  assert.deepEqual(result.before.filter(row => !row.read), untouched);
  assert.deepEqual(result.before.filter(row => row.read),
    Array.from({ length: 23 }, (_, index) => ({ time: index + 1, title: '长安十二时辰', read: true })));
  assert.equal(result.removed, 23);
  assert.deepEqual(result.after, untouched);
  assert.deepEqual(result.page, { total: 0, times: [] });
});
