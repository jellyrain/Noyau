import type { Socket } from 'node:net';
import Fastify from 'fastify';
import { loadPages, openProduct, type HostMigrationOptions, type HostProduct, type HostStartup } from '@rain-noyau/core';
import { operationOutcomeHeader } from '@rain-noyau/extension-contract';
import { createAccess } from './access';
import { accessRoutes, localEntry, requestOrigin } from './access-routes';

export async function serve(product: HostProduct, directory: string, port = 3210,
  options?: HostMigrationOptions<string> & Pick<HostStartup, 'canUpdateInPlace'>) {
  const session = openProduct(product, directory, { ...options, host: 'server', upgrading: !!options?.confirmUpgrade });
  if (session.migrationFailure) console.warn(session.migrationFailure);
  let verificationPage: ReturnType<typeof loadPages> | undefined;
  try {
    if (product.verificationPage !== undefined) verificationPage = loadPages(product.verificationPage, directory, product.page);
  } catch (error) {
    await session.close(error);
    throw error;
  }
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
        if (url.pathname === '/_noyau/access' || url.pathname === '/_noyau/verify.js') return reply.code(404).send();
        const guest = !localEntry(request);
        let verified = false;
        if (guest) {
          const cookie = access.renewBrowser(request.socket.localPort!, request.headers.cookie);
          verified = Boolean(cookie);
          if (cookie) reply.header('set-cookie', cookie);
          else if (!access.settings.lan || access.settings.requireKey) {
            if (access.settings.lan && verificationPage && (request.method === 'GET' || request.method === 'HEAD') &&
                url.pathname !== '/api' && !url.pathname.startsWith('/api/')) {
              const resource = new Request(url, { method: request.method, headers: { accept: request.headers.accept ?? '' } });
              reply.header('noyau-verification-required', 'true');
              return reply.send(await verificationPage(resource, url.pathname));
            }
            return reply.header(operationOutcomeHeader, 'rejected').code(403).send('请从本机入口确认访问权限');
          }
        }
        const response = await session.handle(new Request(url, {
          method: request.method,
          headers: { 'content-type': request.headers['content-type'] ?? '', accept: request.headers.accept ?? '' },
          body: request.method === 'POST' ? request.body : undefined,
          signal: request.method === 'GET' ? request.signal : undefined,
        }), guest ? 'guest' : 'local');
        if (guest && request.method === 'GET' && (!access.settings.lan || (access.settings.requireKey && !verified))) {
          return reply.code(403).send('请从本机入口确认访问权限');
        }
        return reply.send(response);
      },
    });
  });
  try {
    const url = await server.listen({ host: '127.0.0.1', port });
    await session.startHost({
      canUpdateInPlace: options?.canUpdateInPlace,
      report: message => console.warn(message),
      confirmUpgrade: () => options?.confirmUpgrade?.(url),
      active: () => server.server.listening,
      async read(path, body) {
        const response = await fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
        if (!response.ok) throw new Error('本机接口读回失败：' + response.status);
        return (await response.json()).data;
      },
    });
    return { url, close() {
      const draining = session.close();
      return Promise.all([server.close(), draining]).then(() => {});
    } };
  } catch (error) {
    try { await session.close(error); } finally { await server.close(); }
    throw error;
  }
}
