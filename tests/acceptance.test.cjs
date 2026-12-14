const assert = require('node:assert/strict');
const test = require('node:test');
const { acceptanceReport } = require('./acceptance.cjs');

test('双 x64 验收逐组列出缺失的必跑记录', () => {
  const report = acceptanceReport([]);
  assert.equal(report.passed, false);
  assert.deepEqual(Object.keys(report.missing), [
    '同源页面与任务', '独占与双向交接', '保存与任务中断', '局域网与临时 key', '旧样本导入与迁移', '升级与回档',
  ]);
});

test('记录齐全也不能放行跳过、未完成、失败或实测不符的验收', () => {
  const ids = Object.values(acceptanceReport([]).missing).flat();
  const records = ids.map(id => ({ id, operation: '读回', expected: '笔记', actual: '笔记' }));
  const counts = { passed: 1, failed: 0, cancelled: 0, skipped: 0, todo: 0 };
  assert.equal(acceptanceReport(records, counts).passed, true);
  for (const field of ['skipped', 'todo', 'failed', 'cancelled']) {
    assert.equal(acceptanceReport(records, { ...counts, [field]: 1 }).passed, false);
  }
  records[0].actual = '另一条笔记';
  assert.equal(acceptanceReport(records, counts).passed, false);
});
