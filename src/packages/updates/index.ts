import { setTimeout as delay } from 'node:timers/promises';
import { InvalidDraft, type ProductModule } from '@rain-noyau/extension-contract';
import { DownloadFailure, downloadFile } from './download';
import type { Release, UpdateItem, UpdateSource } from './source';

export { githubReleases, manifestSource, type Release, type UpdateItem, type UpdateSource } from './source';

export interface UpdatesOptions {
  product: string;
  version: string;
  directory: string;
  programDirectory?: string;
  intervalMs?: number;
  source: UpdateSource;
  format?: UpdateItem['format'];
  install?(folder: string, item: UpdateItem, when: 'now' | 'onExit'): void;
}

export type UpdateStatus = {
  status: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'failed';
  received?: number;
  total?: number;
  manifest?: string;
  canUpdateInPlace?: boolean;
  version?: string;
  reason?: string;
  when?: 'now' | 'onExit';
};

const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[\w.-]+)?(?:\+[\w.-]+)?$/;

function higher(stable: string, current: string) {
  const next = versionPattern.exec(stable);
  const previous = versionPattern.exec(current)!;
  if (!next || next[4]) return false;
  for (const index of [1, 2, 3]) {
    if (next[index] !== previous[index]) return BigInt(next[index]) > BigInt(previous[index]);
  }
  return !!previous[4];
}

export type DownloadedUpdate = { folder: string; item: UpdateItem };
export interface UpdatesModule extends ProductModule {
  downloaded(): DownloadedUpdate | undefined;
}

export function createUpdatesModule(options: UpdatesOptions): UpdatesModule {
  const { product, version, source, intervalMs } = options;
  if (intervalMs !== undefined && (!Number.isSafeInteger(intervalMs) || intervalMs < 1 || intervalMs > 2147483647)) {
    throw new Error('定时检查间隔须为 1 至 2147483647 毫秒');
  }
  const runtime = process.versions.electron ? 'desktop' : 'server';
  const platform = process.platform === 'win32' ? 'windows' : 'ubuntu';
  const defaultFormat = platform === 'windows' ? 'zip' : 'tar.gz';
  const format = options.format ?? defaultFormat;
  if (format !== defaultFormat && !(runtime === 'desktop' && platform === 'windows' && format === 'exe')) {
    throw new Error('当前运行端不支持这种更新包格式');
  }
  const { arch } = process;
  if (!versionPattern.test(version) || !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(product)) throw new Error('产品或版本不正确');

  let state: UpdateStatus = { status: 'idle' };
  let selected: Release | undefined;
  let downloaded: DownloadedUpdate | undefined;
  let pending: Promise<void> | undefined;
  async function check(signal: AbortSignal) {
    if (state.when || state.status === 'checking' || state.status === 'downloading') return state;
    state = { status: 'checking' };
    selected = undefined;
    downloaded = undefined;
    try {
      const releases = await source(signal);
      let matched = !releases.length;
      for (const release of releases) {
        const { item } = release;
        if (item.product !== product || item.runtime !== runtime || item.platform !== platform ||
          item.arch !== arch || item.format !== format || typeof item.version !== 'string' ||
          !versionPattern.test(item.version) || item.file !== [product, item.version, runtime, platform, arch].join('-') + '.' + format ||
          typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(item.sha256) ||
          !item.noyauVersion || !(runtime === 'desktop' ? item.electronVersion : item.nodeVersion)) continue;
        matched = true;
        if (higher(item.version, selected?.item.version ?? version)) selected = structuredClone(release);
      }
      if (!matched) return state = { status: 'failed', reason: '更新清单中没有匹配当前产品和平台的包' };
      return state = selected ? { status: 'available', version: selected.item.version } : { status: 'current' };
    } catch {
      selected = undefined;
      return state = { status: 'failed', reason: '无法读取更新源清单' };
    }
  }
  async function download(release: Release, progress: UpdateStatus, signal: AbortSignal, directory: string) {
    try {
      const { folder, manifest } = await downloadFile(options, directory, release, progress, signal);
      downloaded = { folder, item: release.item };
      state = { ...progress, status: 'ready', manifest };
    } catch (error) {
      const reason = error instanceof DownloadFailure ? error.message : '下载中断，请检查更新源、网络或存储空间';
      state = { ...progress, status: 'failed', reason };
    }
  }

  return {
    id: 'updates',
    downloaded() { return structuredClone(downloaded); },
    management: ['check', 'status', 'download', ...(runtime === 'desktop' ? ['install'] : [])],
    operations: {},
    actions: {
      ...(runtime === 'desktop' && {
        install(input: unknown) {
          if (!input || typeof input !== 'object' || Object.keys(input).length !== 1 ||
              !('when' in input) || (input.when !== 'now' && input.when !== 'onExit')) throw new InvalidDraft('请只指定安装时机');
          if (!options.install) throw new InvalidDraft('请从可升级桌面包启动');
          if (!downloaded || state.status !== 'ready') throw new InvalidDraft('请先下载可安装的更新包');
          if (state.when && state.when !== input.when) throw new InvalidDraft('已选择安装时机');
          if (!state.when) {
            const { folder, item } = structuredClone(downloaded);
            try { options.install(folder, item, input.when); }
            catch { throw new InvalidDraft('无法安装，请核对更新包或重新下载'); }
            state = { ...state, when: input.when };
          }
          return { when: input.when, version: downloaded.item.version };
        },
      }),
      check(_, { signal }) { return check(signal); },
      status(_, { canUpdateInPlace }) {
        if (runtime !== 'server') return state;
        return { ...state, canUpdateInPlace: canUpdateInPlace?.(product, version) ?? false };
      },
      download(input, { signal, directory }) {
        if (input !== null || !selected) throw new InvalidDraft('请先检查更新，下载时无需指定文件');
        if (state.status === 'downloading' || state.status === 'ready') return state;
        downloaded = undefined;
        state = { status: 'downloading', version: selected.item.version, received: 0 };
        pending = download(selected, state, signal, directory);
        return state;
      },
    },
    async background({ signal }) {
      try {
        if (!intervalMs) await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
        else while (!signal.aborted) {
          await delay(intervalMs, undefined, { signal });
          if (state.status !== 'ready') await check(signal);
        }
      } catch (error) {
        if (!signal.aborted) throw error;
      } finally { await pending; }
    },
  };
}
