const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const test = require('node:test');
const { createOneBotChannel } = require('../src/packages/push-qq-onebot');

async function listen(t, handler) {
  const server = createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise(resolve => server.close(resolve));
  });
  return 'http://127.0.0.1:' + server.address().port + '/bot';
}

test('向指定好友和群 POST 纯文本，以同步成功的消息编号确认发送', async t => {
  const requests = [];
  const baseUrl = await listen(t, async (req, res) => {
    let text = '';
    req.setEncoding('utf8');
    for await (const chunk of req) text += chunk;
    requests.push([req.method, req.url, req.headers.authorization, req.headers['content-type'], JSON.parse(text)]);
    res.end(JSON.stringify({ status: 'ok', retcode: 0, data: { message_id: -42 } }));
  });
  const signal = new AbortController().signal;
  const message = '导出完成 [CQ:at,qq=all]';
  for (const [token, target] of [['test-token', { user_id: 123 }], [undefined, { group_id: '456' }]]) {
    const channel = createOneBotChannel({ baseUrl, token });
    assert.deepEqual(await channel.availability(signal), { available: true });
    assert.deepEqual(await channel.send({ target, message }, signal), { status: 'accepted', receipt: '-42' });
  }
  assert.deepEqual(requests, [
    ['POST', '/bot/send_private_msg', 'Bearer test-token', 'application/json', { user_id: 123, message, auto_escape: true }],
    ['POST', '/bot/send_group_msg', undefined, 'application/json', { group_id: '456', message, auto_escape: true }],
  ]);
});

test('明确拒绝保留原因，异步、缺编号、超时和断线均保留为待确认', { timeout: 10000 }, async t => {
  let respond;
  const baseUrl = await listen(t, (req, res) => respond(req, res));
  const channel = createOneBotChannel({ baseUrl });
  const input = { target: { group_id: 456 }, message: '导出完成' };
  const send = () => channel.send(input, new AbortController().signal);
  for (const status of [401, 403]) {
    respond = (_, res) => res.writeHead(status).end();
    const result = await send();
    assert.equal(result.status, 'failed');
    assert.match(result.reason, new RegExp('鉴权.*' + status));
  }
  respond = (_, res) => res.end(JSON.stringify({ status: 'failed', retcode: 100, wording: '群已禁言' }));
  const refused = await send();
  assert.equal(refused.status, 'failed');
  assert.match(refused.reason, /群已禁言/);

  for (const [status, body] of [
    [200, { status: 'async', retcode: 1, data: { message_id: 10 } }],
    [200, { status: 'ok', retcode: 0, data: {} }],
    [200, { status: 'ok', retcode: 0, data: { message_id: {} } }],
    [202, { status: 'ok', retcode: 0, data: { message_id: 10 } }],
    [504, null],
  ]) {
    respond = (_, res) => res.writeHead(status).end(JSON.stringify(body));
    assert.equal((await send()).status, 'unconfirmed');
  }
  respond = (_, res) => res.end('incomplete');
  assert.equal((await send()).status, 'unconfirmed');
  respond = req => req.socket.destroy();
  assert.equal((await send()).status, 'unconfirmed');
  const received = Promise.withResolvers();
  respond = () => received.resolve();
  const slow = createOneBotChannel({ baseUrl, timeoutMs: 250 });
  const waiting = slow.send(input, new AbortController().signal);
  await received.promise;
  assert.equal((await waiting).status, 'unconfirmed');
});

test('本端配置无效时给出原因，目标含糊时不发起请求', async t => {
  let requests = 0;
  const baseUrl = await listen(t, (_, res) => { requests++; res.end(); });
  const signal = new AbortController().signal;
  for (const options of [{ baseUrl: '' }, { baseUrl: baseUrl + '?' }, { baseUrl, token: 'test-secret\n' }]) {
    const result = await createOneBotChannel(options).availability(signal);
    assert.equal(result.available, false);
    assert.ok(result.reason);
    assert.doesNotMatch(result.reason, /test-secret/);
  }
  const channel = createOneBotChannel({ baseUrl });
  for (const target of ['好友', {}, { user_id: 0 }, { user_id: 1, group_id: 2 }]) {
    assert.equal((await channel.send({ target, message: '导出完成' }, signal)).status, 'failed');
  }
  assert.equal(requests, 0);
});
