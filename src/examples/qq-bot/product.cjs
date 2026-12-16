const { randomUUID } = require('node:crypto');
const { createServer } = require('node:http');
const { join } = require('node:path');
const { createCredentialsModule } = require('../../packages/credentials');
const { createPushModule } = require('../../packages/push');
const { createQQBotChannel } = require('../../packages/push-qq-bot');
const { createOneBotChannel } = require('../../packages/push-qq-onebot');

exports.createQQProduct = function (baseUrl) {
  const applications = [{ appId: '10001', credentialRef: 'notice' }];
  const credentials = createCredentialsModule({ external: ref => ref === 'notice' ? 'demo-secret' : undefined });
  const bot = createQQBotChannel({ applications, baseUrl });
  const oneBot = createOneBotChannel({ baseUrl });
  const push = createPushModule([bot, oneBot], { managed: true, reliable: true, credentials });
  return {
    simulateChat(line) {
      const [kind, content, extra] = line.trim().split(/\s+/);
      if (!content || extra || !['私聊', '群聊'].includes(kind)) return false;
      const message = { content, timestamp: new Date().toISOString() };
      return bot.receiveVerifiedEvent('10001', kind === '私聊'
        ? { op: 0, t: 'C2C_MESSAGE_CREATE', d: { ...message, author: { user_openid: 'Alice' } } }
        : { op: 0, t: 'GROUP_AT_MESSAGE_CREATE', d: { ...message, group_openid: 'Team_A' } });
    },
    page: join(__dirname, 'ui'),
    modules: [credentials, { ...push, management: [...push.management, 'list'] }],
    managementAccess: { push: {
      channels: 'local', configure: 'local', setEnabled: 'local', testConnection: 'local', testSend: 'local', list: 'local',
    } },
  };
};

exports.simulateQQ = async function (receive) {
  const service = createServer(async (request, response) => {
    const reply = data => response.end(JSON.stringify(data));
    let text = '';
    request.setEncoding('utf8');
    for await (const chunk of request) text += chunk;
    let body;
    try { body = JSON.parse(text); }
    catch { return response.writeHead(400).end(); }
    if (request.url === '/app/getAppAccessToken') {
      if (body?.appId !== '10001' || body.clientSecret !== 'demo-secret') return response.writeHead(401).end();
      return reply({ access_token: 'demo-token', expires_in: 7200 });
    }
    if (request.url === '/get_status') return reply({ status: 'ok', retcode: 0, data: { good: true } });
    if (request.url === '/send_group_msg' && body?.group_id) {
      receive(body.group_id, body.message);
      return reply({ status: 'ok', retcode: 0, data: { message_id: Date.now() } });
    }
    const match = /^\/v2\/(?:users|groups)\/([\w-]+)\/messages$/.exec(request.url);
    if (!match || body?.msg_type !== 0) return response.writeHead(400).end();
    if (request.headers.authorization !== 'QQBot demo-token') return response.writeHead(401).end();
    if (body.content === '拒绝') return response.writeHead(403).end();
    receive(match[1], body.content);
    if (body.content === '断线') return request.socket.destroy();
    reply({ id: randomUUID() });
  });
  await new Promise(resolve => service.listen(0, '127.0.0.1', resolve));
  return {
    url: 'http://127.0.0.1:' + service.address().port,
    close: () => new Promise(resolve => service.close(resolve)),
  };
};
