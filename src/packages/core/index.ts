import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { InvalidDraft, NonEmptyDirectory, operationOutcomeHeader, type ActionContext, type Json, type Model, type Operation } from '@rain-noyau/extension-contract';
import { openDatabase } from './database';
import { readDiagnostics } from './diagnostic-history';
import { lockDirectory, type DirectoryLock } from './directory-lock';
import { registerModules, type RegisteredModule, type RegisteredOperation } from './modules';
import { ModuleObservation } from './observation';
import { inside, loadPages } from './pages';
import { openMigratedData, type MigrationOptions } from './migration';
import { pausePortableWork } from './portable';
import { firstLaunch, recoveryReport, requireDatabase, type HostProduct } from './upgrade';

const { version } = require('../package.json') as { version: string };

export { DataDirectoryInUseError } from './directory-lock';
export { loadPages } from './pages';
export { bindProductDirectory, launchProduct, type CandidateInfo, type ProductLauncher } from './launcher';
export type { PortableOptions } from './portable';
export type { HostProduct, UpgradeDeclaration } from './upgrade';
export { MigrationRecoveryError, type MigrationOptions, type HostMigrationOptions } from './migration';
export type ProductSession = ReturnType<typeof openProduct>;

export interface HostStartup extends Pick<ActionContext, 'canUpdateInPlace'> {
  report(message: string): void | Promise<void>;
  confirmUpgrade?(): void | Promise<void>;
  read(path: string, body: string): Promise<Json>;
  active(): boolean;
}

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

type SessionOptions = MigrationOptions & Pick<ActionContext, 'host'> & { selectImportFile?(): Promise<string | null> };

export function openProduct(product: HostProduct, directory: string, options: SessionOptions = {}) {
  if (!options.upgradeId && !options.upgrading) mkdirSync(directory, { recursive: true });
  const actualDirectory = realpathSync.native(directory);
  const lock = lockDirectory(actualDirectory, () => {
    for (const page of [product.page, product.verificationPage]) {
      if (page && existsSync(page) && (inside(directory, page) || inside(actualDirectory, realpathSync.native(page)))) {
        throw new InvalidDraft('请将产品页面和验证页面放在资料目录外，再整份替换');
      }
    }
  });
  try {
    return openSession(product, actualDirectory, lock, options);
  } catch (error) {
    lock.close();
    throw error;
  }
}

function openSession(product: HostProduct, directory: string, lock: DirectoryLock, options: SessionOptions) {
  const { host, selectImportFile } = options;
  const maxDraftBytes = product.maxDraftBytes ?? 1024 * 1024;
  if (!Number.isSafeInteger(maxDraftBytes) || maxDraftBytes < 1) throw new RangeError('maxDraftBytes 须为正整数');
  const paused = pausePortableWork(directory, lock, options.portable);
  lock.recover();
  const launch = options.upgradeId ? firstLaunch(product, directory, lock, options.upgradeId) : undefined;
  const report = launch ? undefined : recoveryReport(product, directory, lock);
  if (launch) options = { upgrading: true, retryMigration: true };
  const migration = openMigratedData(product, directory, lock, options, migrating => {
    if (options.upgrading) requireDatabase(directory);
    launch?.start();
    const registry = registerModules(product);
    const servePage = loadPages(product.page, directory);
    return { registry, servePage, ...openDatabase(directory, [...registry.values()], lock, migrating) };
  });
  const database = migration.data;
  const { registry, servePage } = database;
  let readBack = false;
  let canUpdateInPlace: HostStartup['canUpdateInPlace'];

  function isConfirmation(module: RegisteredModule, name: string) {
    return module.id === 'transfer' && name === 'import' && module.management.has('preview') && module.management.has(name);
  }

  async function dispatch(request: Request, url: URL, entry: 'local' | 'guest'): Promise<Response> {
    const { pathname } = url;
    const attachment = /^\/api\/attachments\/([0-9a-f]{64})$/.exec(pathname);
    const match = attachment ? ['', 'attachments', 'read'] : /^\/api\/modules\/([^/]+)\/([^/]+)$/.exec(pathname);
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
    if (!module || !operation || (attachment && !module.attachmentFields)) return new Response(null, { status: 404 });
    const scope = module.management.get(name);
    const denied = scope === 'background' || (scope === 'local' && entry !== 'local');
    const emptyOnly = denied && module.allowEmptyImport && name === 'import' && request.method === 'POST';
    if (denied && !emptyOnly) {
      return rejectedOperation(403, '当前入口无权调用此管理操作');
    }
    if (restoring) return rejectedOperation(503, '正在恢复资料，请稍后重试');
    const observation = module.observation;
    if (migration.awaitingConfirmation && !observation?.operations.has(name)) return rejectedOperation(503, '请先确认升级成功');
    if (attachment) {
      if (!('transaction' in operation)) return new Response(null, { status: 404 });
      if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 });
      return enqueue(() => invoke(module, operation, { ref: attachment[1] }, content => {
        if (typeof content !== 'string') return new Response(null, { status: 404 });
        return new Response(request.method === 'HEAD' ? null : Buffer.from(content, 'base64'), {
          headers: {
            'cache-control': 'no-store',
            'content-type': 'application/octet-stream',
            'x-content-type-options': 'nosniff',
            'content-security-policy': "default-src 'none'; sandbox",
            'cross-origin-resource-policy': 'same-origin',
          },
        });
      }, { mode: 'read' }));
    }
    if (request.method === 'GET' && observation?.operations.has(name)) {
      const draft = url.searchParams.get('input');
      let input: unknown = null;
      if (draft !== null) {
        if (!observation.inputs.has(name)) return rejectedOperation(400, '此订阅读取不接受参数');
        if (Buffer.byteLength(draft) > maxDraftBytes) return rejectedOperation(413, '订阅参数过大');
        try {
          input = JSON.parse(draft);
        } catch {
          return rejectedOperation(400, '无效的订阅参数');
        }
      }
      const since = url.searchParams.get('since');
      const signal = AbortSignal.any([request.signal, shutdown.signal]);
      await observation.wait(since, signal);
      if (signal.aborted) return new Response(null, { status: 503 });
      if (since === observation.revision) return new Response(null, { status: 204 });
      return enqueue(() => execute(module, operation, input, observation.revision));
    }
    if (request.method !== 'POST') return new Response(null, { status: 405 });
    if (isConfirmation(module, name)) return submit(request, module, operation, 'confirm');
    if (id === 'transfer' && name === 'preview' && scope && selectImportFile) {
      return worker(submit(request, module, operation, 'select'));
    }
    return schedule(operation, () => submit(request, module, operation, emptyOnly ? 'empty' : undefined));
  }

  async function submit(request: Request, module: RegisteredModule, operation: RegisteredOperation, step?: 'select' | 'confirm' | 'empty') {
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
    if (step === 'select') {
      const file = await selectImportFile!();
      return enqueue(() => execute(module, operation, input, undefined, file));
    }
    if (step === 'empty' && input && typeof input === 'object' && 'replace' in input && input.replace === true) {
      return rejectedOperation(403, '当前入口无权整份替换资料');
    }
    if (step !== 'confirm') return execute(module, operation, input);
    if (closed || restoring) return rejectedOperation(503, '资料目录已停止受理操作');
    if (!database.canConfirm(input)) return rejectedOperation(409, '请先预览并确认整份替换');
    restoring = true;
    const restart = started;
    try {
      background.abort();
      // 已接收的操作可能还要入队提交。等它们收尾后，才把替换本身排进事务队列。
      while (workers.size) await Promise.allSettled(workers);
      if (closed) return rejectedOperation(503, '资料目录已停止受理操作');
      return await enqueue(() => execute(module, operation, input));
    } finally {
      restoring = false;
      started = false;
      if (restart) startBackground();
    }
  }

  async function invoke<T>(module: RegisteredModule, operation: RegisteredOperation, input: unknown,
    finish: (value: Json | void) => T,
    { mode, selectedFile, runId }: { mode?: 'read' | 'write'; selectedFile?: string | null; runId?: string } = {}) {
    if ('transaction' in operation) {
      const run = operation.transaction;
      return database.transaction(module, async (use, snapshot) => {
        if (selectedFile !== undefined) snapshot.selectedFile = selectedFile;
        return finish(await run(input, use, snapshot));
      }, mode, { operation, runId });
    }
    let active = true;
    let committed = false;
    let settled: Promise<void> | undefined;
    let failure: { error: unknown } | undefined;
    const context: ActionContext = {
      host, directory, page: product.page, verificationPage: product.verificationPage, canUpdateInPlace,
      signal: shutdown.signal,
      transaction(run) {
        if (!active) return Promise.reject(new Error('模块操作已经结束'));
        const result = enqueue(() => database.transaction(module, run, 'write', { runId }));
        // 事务按入队顺序结束，等待最后一次即可覆盖本次操作的所有提交。
        settled = result.then(() => { committed = true; }, error => { failure ??= { error }; });
        return result;
      },
    };
    if (module.id === 'diagnostics' && module.management.has('export') && operation === module.operations.get('export')) {
      context.readDiagnostics = input => {
        if (!active) throw new Error('模块操作已经结束');
        return enqueue(() => readDiagnostics(input, !!registry.get('push')?.registerPush, async (id, name, query) => {
          const owner = registry.get(id);
          const read = owner?.operations.get(name);
          if (!owner || !read || !('transaction' in read)) throw new InvalidDraft('缺少诊断所需的历史查询');
          return database.transaction(owner, use => read.transaction(query, use), 'read');
        }));
      };
    }
    try {
      let value;
      try {
        value = await operation.action(input, context);
      } finally {
        active = false;
        await settled;
      }
      if (failure) throw failure.error;
      return finish(value);
    } catch (error) {
      if (committed) throw new Error('模块操作已部分提交，请查询结果', { cause: error });
      throw error;
    }
  }

  async function execute(module: RegisteredModule, operation: RegisteredOperation, input: unknown, revision?: string, selectedFile?: string | null) {
    try {
      const response = await invoke(module, operation, input, value => {
        return Response.json({ data: value ?? null, version, revision }, { headers: { 'cache-control': 'no-store' } });
      }, { mode: revision === undefined && !migration.awaitingConfirmation ? 'write' : 'read', selectedFile });
      if (migration.awaitingConfirmation && (!launch || launch.matches(module, operation))) readBack = true;
      return response;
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
  let restoring = false;
  let background = new AbortController();
  const shutdown = new AbortController();
  const workers = new Set<Promise<unknown>>();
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
  function worker<T>(result: Promise<T>) {
    workers.add(result);
    return track(result.finally(() => workers.delete(result)));
  }
  function schedule<T>(operation: RegisteredOperation, work: () => Promise<T>) {
    return 'transaction' in operation ? enqueue(work) : worker(work());
  }
  function startBackground() {
    if (paused || started || closed || restoring || migration.awaitingConfirmation) return;
    started = true;
    background = new AbortController();
    const { signal } = background;
    for (const module of product.modules) {
      const run = module.background;
      if (!run) continue;
      const owner = registry.get(module.id)!;
      let active = true;
      void worker(Promise.resolve().then(async () => {
        if (signal.aborted) return;
        await run({
          directory,
          signal, shutdownSignal: shutdown.signal,
          changes() {
            if (!active) throw new Error('模块后台运行已结束');
            const observation = owner.observation ??= new ModuleObservation(new Set());
            return observation.changes(signal);
          },
          async transaction(action) {
            if (!active) throw new Error('模块后台运行已结束');
            return enqueue(() => database.transaction(owner, action));
          },
          async call(id, name, input = null, runId) {
            if (!active || closed || restoring) throw new Error('资料目录已停止受理操作');
            const target = registry.get(id);
            const operation = target?.operations.get(name);
            if (!target || !operation) throw new Error('未注册的模块操作：' + id + '/' + name);
            if (isConfirmation(target, name)) throw new InvalidDraft('请通过授权的页面请求确认整份替换');
            const draft = structuredClone(input);
            const source = owner.id === 'tasks' ? { runId } : {};
            try {
              return await schedule(operation, () => invoke(target, operation, draft, value => value, source));
            } catch (error) {
              throw (await storageFullError(error)) ?? error;
            }
          },
        });
      }).catch(error => console.error(module.id + ' 后台运行失败', error)).finally(() => { active = false; }));
    }
  }
  function handle(request: Request, entry: 'local' | 'guest' = 'guest'): Promise<Response> {
    if (closed) return Promise.resolve(rejectedOperation(503, '资料目录已停止受理操作'));
    const url = new URL(request.url);
    const { pathname } = url;
    if (pathname === '/api' || pathname.startsWith('/api/')) {
      return track(dispatch(request, url, entry));
    }
    return track(servePage(request, pathname));
  }
  let closing: Promise<void> | undefined;
  function close(reason?: unknown) {
    if (closed) return closing;
    closed = true;
    shutdown.abort();
    background.abort();
    function release() {
      try {
        database.close();
        migration.rollback(reason);
      } finally { lock.close(); }
    }
    if (pending.size) closing = Promise.allSettled(pending).then(() => tail).then(release);
    else release();
    return closing;
  }
  function confirmUpgrade() {
    if (closed) throw new Error('资料目录已关闭');
    if (launch) throw new Error('请在运行端完成首次启动读回');
    migration.confirm();
  }
  async function startHost(host: HostStartup) {
    canUpdateInPlace = host.canUpdateInPlace;
    if (report) {
      await host.report(report.message);
      report.acknowledge();
    }
    if (migration.awaitingConfirmation) {
      if (launch) await launch.verify(host.read);
      else if (host.confirmUpgrade) await host.confirmUpgrade();
      else throw new Error('须由产品确认就绪');
      if (!readBack) throw new Error('首次启动未从原资料目录读回产品数据');
      if (closed || !host.active()) throw new Error('首次启动提前退出');
      migration.confirm(launch?.commit);
    }
    startBackground();
  }
  return { handle, maxDraftBytes, startHost, startBackground, close, confirmUpgrade, migrationFailure: migration.failure };
}
