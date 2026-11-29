import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { createAccess } from './access';
import { settingsPage, verificationPage, verificationScript } from './access-pages';

function socketAddress(address?: string) {
  return address?.replace(/^::ffff:(?=\d+\.)/, '');
}

export function localEntry(request: FastifyRequest) {
  return socketAddress(request.socket.localAddress) === '127.0.0.1' &&
    socketAddress(request.socket.remoteAddress)?.startsWith('127.');
}

export function requestOrigin(request: FastifyRequest) {
  const address = socketAddress(request.socket.localAddress)!;
  const host = address.includes(':') ? '[' + address.split('%')[0] + ']' : address;
  return 'http://' + host + (request.socket.localPort === 80 ? '' : ':' + request.socket.localPort);
}

export function sendPage(reply: FastifyReply, html: string) {
  return reply.type('text/html; charset=utf-8')
    .header('content-security-policy', "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'")
    .header('referrer-policy', 'same-origin')
    .send(html);
}

type Fields = Record<string, unknown>;
const formType = 'application/x-www-form-urlencoded';

export async function accessRoutes(router: FastifyInstance, access: ReturnType<typeof createAccess>) {
  router.addContentTypeParser(formType, { parseAs: 'string' }, (_req, text, done) => {
    done(null, Object.fromEntries(new URLSearchParams(text as string)));
  });
  router.addHook('onRequest', async (request, reply) => {
    if (request.method !== 'POST') return;
    const type = request.headers['content-type']?.split(';')[0];
    if (type === formType && request.headers.origin !== requestOrigin(request)) return reply.code(403).send();
    if (type !== formType && type !== 'application/json') return reply.code(415).send();
  });
  const isForm = (request: FastifyRequest) => request.headers['content-type']?.split(';')[0] === formType;
  const options = { bodyLimit: 1024 };

  router.register(async admin => {
    admin.addHook('onRequest', async (request, reply) => {
      if (!localEntry(request)) return reply.code(403).send();
    });
    admin.get('/_noyau/access', async (request, reply) => sendPage(reply, settingsPage(access.settings, request.socket.localPort!)));
    admin.get('/api/server/access', async () => access.settings);
    admin.post<{ Body: Fields }>('/api/server/access', options, async (request, reply) => {
      const body = isForm(request) ? { lan: request.body?.lan === 'on', requireKey: request.body?.requireKey === 'on' } : request.body;
      if (typeof body?.lan !== 'boolean' || (body.requireKey !== undefined && typeof body.requireKey !== 'boolean')) {
        return reply.code(400).send();
      }
      const settings = await access.configure(body.lan, body.requireKey);
      return isForm(request) ? reply.redirect('/_noyau/access', 303) : settings;
    });
    admin.post('/api/server/key', options, async (request, reply) => {
      const key = access.issueKey();
      if (!key) return reply.code(403).send();
      return isForm(request) ? sendPage(reply, settingsPage(access.settings, request.socket.localPort!, key)) : { key };
    });
  });
  router.get('/_noyau/verify.js', async (_request, reply) => reply.type('text/javascript').send(verificationScript));
  router.post<{ Body: Fields }>('/api/server/verify', options, async (request, reply) => {
    const result = access.verify(request.socket.localPort!, request.body?.key, request.body?.browserGrant);
    if (!result) {
      reply.code(403);
      return isForm(request) ? sendPage(reply, verificationPage(true)) : reply.send();
    }
    reply.header('set-cookie', result.cookie);
    return isForm(request) ? reply.redirect('/', 303) : { verified: true, browserGrant: result.browserGrant };
  });
}
