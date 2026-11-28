import { mkdirSync } from 'node:fs';
import { InvalidDraft, type ProductEntry } from '@noyau/extension-contract';
import { openDatabase } from './database';
import { registerModules } from './modules';
import { loadPages } from './pages';

const { version } = require('../package.json') as { version: string };

export function openProduct(product: ProductEntry, directory: string) {
  const maxDraftBytes = product.maxDraftBytes ?? 1024 * 1024;
  if (!Number.isSafeInteger(maxDraftBytes) || maxDraftBytes < 1) throw new RangeError('maxDraftBytes 须为正整数');
  const registry = registerModules(product.modules);
  mkdirSync(directory, { recursive: true });
  const servePage = loadPages(product.page, directory);
  const database = openDatabase(directory, registry.values());

  async function dispatch(request: Request, pathname: string): Promise<Response> {
    const match = /^\/api\/modules\/([^/]+)\/([^/]+)$/.exec(pathname);
    if (!match) return new Response(null, { status: 404 });
    let id: string, name: string;
    try {
      id = decodeURIComponent(match[1]);
      name = decodeURIComponent(match[2]);
    } catch {
      return new Response(null, { status: 400 });
    }
    const module = registry.get(id);
    const operation = module?.operations.get(name);
    if (!module || !operation) return new Response(null, { status: 404 });
    if (request.method !== 'POST') return new Response(null, { status: 405 });
    if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return new Response(null, { status: 415 });
    }
    const body = await request.arrayBuffer();
    if (body.byteLength > maxDraftBytes) return new Response(null, { status: 413 });
    let input: unknown;
    try {
      input = JSON.parse(new TextDecoder().decode(body));
    } catch {
      return new Response(null, { status: 400 });
    }
    try {
      return await database.transaction(module, async use => {
        const data = (await operation(input, use)) ?? null;
        return Response.json({ data, version }, { headers: { 'cache-control': 'no-store' } });
      });
    } catch (error) {
      if (error instanceof InvalidDraft) return new Response(error.message, { status: 400 });
      throw error;
    }
  }

  let closed = false;
  let pending = 0;
  let tail = Promise.resolve();
  function handle(request: Request): Promise<Response> {
    if (closed) return Promise.resolve(new Response(null, { status: 503 }));
    const { pathname } = new URL(request.url);
    if (pathname !== '/api' && !pathname.startsWith('/api/')) return servePage(request, pathname);
    pending++;
    const result = tail.then(() => dispatch(request, pathname)).finally(() => { pending--; });
    tail = result.then(() => {}, () => {});
    return result;
  }
  let closing: Promise<void> | undefined;
  function close() {
    if (closed) return closing;
    closed = true;
    if (pending) closing = tail.then(database.close);
    else database.close();
    return closing;
  }
  return { handle, maxDraftBytes, close };
}
