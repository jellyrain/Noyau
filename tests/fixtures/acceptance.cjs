const assert = require('node:assert/strict');

const prefix = '验收记录 ';

function check(t, id, expected, actual) {
  t.diagnostic(prefix + JSON.stringify({ id, operation: t.fullName, expected, actual }));
  assert.deepEqual(actual, expected);
}

module.exports = { prefix, check };
