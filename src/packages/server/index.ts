import type { Socket } from 'node:net';
import Fastify from 'fastify';
import { openProduct } from '@rain-noyau/core';
import { operationOutcomeHeader, type ProductEntry } from '@rain-noyau/extension-contract';
import { createAccess } from './access';
import { accessRoutes, localEntry, requestOrigin, sendPage } from './access-routes';
import { verificationPage } from './access-pages';

export async function serve(product: ProductEntry, directory: string, port = 3210) {
  const session = openProduct(product, directory);
  const server = Fastify();
  const access = createAccess(server.server);
  const awaitingFirstRequest = new Set<Socket>();
  server.server.on('connection', socket => {
    awaitingFirstRequest.add(socket);
    socket.once('close', () => awaitingFirstRequest.delete(socket));
  });
  server.server.on('request', request => awaitingFirstRequest.delete(request.socket));
  server.addHook('onRequest', async (request, reply) => {
    const origin = requestOrigin(request);
    if ('http://' + request.headers.host !== origin || (request.headers.origin !== undefined && request.headers.origin !== origin)) {
      return reply.code(403).send();
    }
    reply.header('cache-control', 'no-store');
  });
  server.addHook('onResponse', async () => {
    // 停止监听时仍在发送回执的连接，响应结束后才成为空闲连接。
    if (!server.server.listening) server.server.closeIdleConnections();
  });
  server.addHook('preClose', async () => {
    await access.stop();
    // 浏览器预连接可能一直不发请求，Node 的 closeIdleConnections 不会收掉它。
    for (const socket of awaitingFirstRequest) socket.destroy();
  });
  server.addHook('onClose', async () => session.close());

  server.register(async router => accessRoutes(router, access));

  server.register(async pages => {
    pages.removeContentTypeParser('application/json');
    pages.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => done(null, body));
    pages.route<{ Body: string }>({
      method: ['GET', 'HEAD', 'POST'],
      url: '/*',
      bodyLimit: session.maxDraftBytes,
      async handler(request, reply) {
        const url = new URL(requestOrigin(request) + request.url);
        if (!localEntry(request)) {
          const cookie = access.renewBrowser(request.socket.localPort!, request.headers.cookie);
          if (cookie) reply.header('set-cookie', cookie);
          else if (!access.settings.lan || access.settings.requireKey) {
            if (access.settings.lan && request.method === 'GET' && url.pathname !== '/api' &&
                !url.pathname.startsWith('/api/') && (url.pathname === '/' || request.headers.accept?.includes('text/html'))) {
              return sendPage(reply, verificationPage());
            }
            return reply.header(operationOutcomeHeader, 'rejected').code(403).send('请从本机入口确认访问权限');
          }
        }
        const response = await session.handle(new Request(url, {
          method: request.method,
          headers: { 'content-type': request.headers['content-type'] ?? '', accept: request.headers.accept ?? '' },
          body: request.method === 'POST' ? request.body : undefined,
        }));
        return reply.send(response);
      },
    });
  });
  try {
    const url = await server.listen({ host: '127.0.0.1', port });
    return { url, close: () => server.close() };
  } catch (error) {
    await server.close();
    throw error;
  }
}
