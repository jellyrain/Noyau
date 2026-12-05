import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { InvalidDraft, NonEmptyDirectory, operationOutcomeHeader, type Model, type Operation, type ProductEntry } from '@rain-noyau/extension-contract';
import { openDatabase } from './database';
import { lockDirectory, type DirectoryLock } from './directory-lock';
import { registerModules } from './modules';
import { inside, loadPages } from './pages';

const { version } = require('../package.json') as { version: string };

export { DataDirectoryInUseError } from './directory-lock';
export { loadPages } from './pages';

export function createCacheCleanup(models: readonly Model[]): Operation {
  const cacheModels = new Set(models);
  return (_, use) => {
    let removed = 0;
    for (const model of cacheModels) removed += use(model).remove({});
    return removed;
  };
}

function rejectedOperation(status: number, message: string) {
  return new Response(message, { status, headers: { [operationOutcomeHeader]: 'rejected' } });
}

async function storageFullError(error: unknown) {
  if (error instanceof Error && 'errcode' in error && error.errcode === 13 /* SQLITE_FULL */) {
    const { OperationError } = await import('@rain-noyau/extension-contract/client');
    const failure = new OperationError(507, '资料目录空间不足', true);
    failure.cause = error;
    return failure;
  }
}

export function openProduct(product: ProductEntry, directory: string) {
  mkdirSync(directory, { recursive: true });
  const actualDirectory = realpathSync.native(directory);
  const lock = lockDirectory(actualDirectory, () => {
    for (const page of [product.page, product.verificationPage]) {
      if (page && existsSync(page) && (inside(directory, page) || inside(actualDirectory, realpathSync.native(page)))) {
        throw new InvalidDraft('请将产品页面和验证页面放在资料目录外，再整份替换');
      }
    }
  });
  try {
    return openSession(product, actualDirectory, lock);
  } catch (error) {
    lock.close();
    throw error;
  }
}

function openSession(product: ProductEntry, directory: string, lock: DirectoryLock) {
  const maxDraftBytes = product.maxDraftBytes ?? 1024 * 1024;
  if (!Number.isSafeInteger(maxDraftBytes) || maxDraftBytes < 1) throw new RangeError('maxDraftBytes 须为正整数');
  const registry = registerModules(product.modules);
  const servePage = loadPages(product.page, directory);
  const database = openDatabase(directory, [...registry.values()], lock);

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
      return await database.transaction(module, async (use, snapshot) => {
        const data = (await operation(input, use, snapshot)) ?? null;
        return Response.json({ data, version }, { headers: { 'cache-control': 'no-store' } });
      });
    } catch (error) {
      if (error instanceof NonEmptyDirectory) return rejectedOperation(409, error.message);
      if (error instanceof InvalidDraft) return rejectedOperation(400, error.message);
      const failure = await storageFullError(error);
      if (failure) return rejectedOperation(failure.status, failure.message);
      throw error;
    }
  }

  let closed = false;
  let started = false;
  const shutdown = new AbortController();
  const pending = new Set<Promise<unknown>>();
  let tail = Promise.resolve();
  function track<T>(result: Promise<T>) {
    pending.add(result);
    return result.finally(() => { pending.delete(result); });
  }
  function enqueue<T>(work: () => Promise<T>) {
    const result = tail.then(work);
    tail = result.then(() => {}, () => {});
    return track(result);
  }
  function startBackground() {
    if (started || closed) return;
    started = true;
    for (const module of product.modules) {
      const run = module.background;
      if (!run) continue;
      const owner = registry.get(module.id)!;
      let active = true;
      void track(Promise.resolve().then(async () => {
        if (closed) return;
        await run({
          signal: shutdown.signal,
          async transaction(action) {
            if (!active) throw new Error('模块后台运行已结束');
            return enqueue(() => database.transaction(owner, action));
          },
          async call(id, name, input = null) {
            if (!active || closed) throw new Error('资料目录已停止受理操作');
            const target = registry.get(id);
            const operation = target?.operations.get(name);
            if (!target || !operation) throw new Error('未注册的模块操作：' + id + '/' + name);
            const draft = structuredClone(input);
            try {
              return await enqueue(() => database.transaction(target, (use, snapshot) => operation(draft, use, snapshot)));
            } catch (error) {
              throw (await storageFullError(error)) ?? error;
            }
          },
        });
      }).catch(error => console.error(module.id + ' 后台运行失败', error)).finally(() => { active = false; }));
    }
  }
  function handle(request: Request): Promise<Response> {
    if (closed) return Promise.resolve(rejectedOperation(503, '资料目录已停止受理操作'));
    const { pathname } = new URL(request.url);
    if (pathname === '/api' || pathname.startsWith('/api/')) {
      return enqueue(() => dispatch(request, pathname));
    }
    return track(servePage(request, pathname));
  }
  let closing: Promise<void> | undefined;
  function release() {
    database.close();
    lock.close();
  }
  function close() {
    if (closed) return closing;
    closed = true;
    shutdown.abort();
    if (pending.size) closing = Promise.allSettled(pending).then(() => tail).then(release);
    else release();
    return closing;
  }
  return { handle, maxDraftBytes, startBackground, close };
}
