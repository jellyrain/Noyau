const assert = require('node:assert/strict');

exports.callModule = async function (session, id, operation = 'list', input = null, entry = 'local', expected = 200) {
  const path = id + '/' + operation;
  const response = await session.handle(new Request('http://product/api/modules/' + path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
  }), entry);
  if (response.status !== expected) assert.fail(path + ' ' + response.status + ' ' + await response.text());
  if (expected === 200) return (await response.json()).data;
};
