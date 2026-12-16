const { join } = require('node:path');
const { createCredentialsModule } = require('../../src/packages/credentials');
const { createPushModule } = require('../../src/packages/push');

exports.credentialProduct = (options, address) => {
  const credentials = createCredentialsModule(options);
  const channel = {
    id: 'example',
    async availability() {
      return credentials.status('bot');
    },
    async send({ message }, signal) {
      const result = await credentials.resolve('bot');
      if (!result.available) return { status: 'failed', reason: result.reason };
      if (/[^\x21-\x7e]/.test(result.value)) return { status: 'failed', reason: '凭据格式无效' };
      try {
        const response = await fetch(address, {
          method: 'POST', signal, body: message, redirect: 'error',
          headers: { authorization: 'Bearer ' + result.value },
        });
        return response.ok ? { status: 'accepted', receipt: 'ok' } : { status: 'failed', reason: '发送失败' };
      } catch {
        return { status: 'unconfirmed', reason: '未取得渠道回执' };
      }
    },
  };
  return {
    page: join(__dirname, 'management-page'),
    modules: [credentials, createPushModule([channel])],
    managementAccess: { credentials: { set: 'local', remove: 'local', status: 'guest', list: 'local' } },
  };
};
