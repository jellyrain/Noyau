import { networkInterfaces } from 'node:os';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { createAccess } from './access';

const { version } = require('../package.json') as { version: string };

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

type AccessRequest = FastifyRequest<{ Body: Record<string, unknown> | null }>;
type AccessHandler = (request: AccessRequest, reply: FastifyReply) => unknown;

export async function accessRoutes(router: FastifyInstance, access: ReturnType<typeof createAccess>) {
  function operation(name: string, method: 'GET' | 'POST', path: string, handler: AccessHandler, localOnly = true) {
    for (const moduleCall of [false, true]) {
      router.route<{ Body: Record<string, unknown> | null }>({
        method: moduleCall ? 'POST' : method,
        url: moduleCall ? '/api/modules/system/' + name : '/api/server/' + path,
        bodyLimit: 1024,
        async onRequest(request, reply) {
          if (localOnly && !localEntry(request)) return reply.code(403).send();
          if (request.method === 'POST' && request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
            return reply.code(415).send();
          }
        },
        async handler(request, reply) {
          const data = await handler(request, reply);
          if (!reply.sent) return moduleCall ? { data, version } : data;
        },
      });
    }
  }

  operation('getAccess', 'GET', 'access', () => access.settings);
  operation('setAccess', 'POST', 'access', async ({ body }, reply) => {
    if (typeof body?.lan !== 'boolean' || (body.requireKey !== undefined && typeof body.requireKey !== 'boolean')) {
      return reply.code(400).send();
    }
    return access.configure(body.lan, body.requireKey);
  });
  operation('getAccessUrls', 'GET', 'urls', request => {
    if (!access.settings.lan) return [];
    return Object.values(networkInterfaces()).flatMap(addresses => (addresses ?? [])
      .filter(address => !address.internal && !(address.family === 'IPv6' && address.scopeid))
      .map(({ address, family }) => 'http://' + (family === 'IPv6' ? '[' + address + ']' : address) + ':' + request.socket.localPort));
  });
  operation('issueKey', 'POST', 'key', (_request, reply) => {
    const key = access.issueKey();
    return key ? { key } : reply.code(403).send();
  });
  operation('verifyAccess', 'POST', 'verify', ({ socket, body }, reply) => {
    const result = access.verify(socket.localPort!, body?.key, body?.browserGrant);
    if (!result) return reply.code(403).send();
    reply.header('set-cookie', result.cookie);
    return { verified: true, browserGrant: result.browserGrant };
  }, false);
}
