export type UpdateItem = {
  product: string;
  version: string;
  runtime: 'desktop' | 'server';
  platform: 'windows' | 'ubuntu';
  arch: string;
  format: 'zip' | 'exe' | 'tar.gz';
  file: string;
  sha256: string;
  noyauVersion: string;
  nodeVersion?: string;
  electronVersion?: string;
};

export type Release = { item: UpdateItem; url: string };
export type UpdateSource = (signal: AbortSignal) => Promise<readonly Release[]>;

function checkURL(url: string) {
  const { protocol, hostname } = new URL(url);
  if (protocol === 'https:' || protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(hostname)) return;
  throw new Error('更新源和文件须使用 HTTPS，只有本机测试允许 HTTP');
}

export async function request(url: string, signal: AbortSignal) {
  for (let redirects = 0; redirects <= 5; redirects++) {
    checkURL(url);
    const response = await fetch(url, { signal, redirect: 'manual' });
    if (response.ok) return response;
    await response.body?.cancel();
    const location = response.headers.get('location');
    if (!location || ![301, 302, 303, 307, 308].includes(response.status)) break;
    url = new URL(location, url).href;
  }
  throw new Error('更新源请求失败');
}

export function manifestSource(url: string): UpdateSource {
  checkURL(url);
  return async signal => {
    const response = await request(url, signal);
    const items: UpdateItem[] = await response.json();
    return items.map(item => ({ item, url: new URL(item.file, url).href }));
  };
}

interface GitHubRelease {
  draft: boolean;
  prerelease: boolean;
  assets: { name: string; browser_download_url: string }[];
}

export function githubReleases(repository: string, api = 'https://api.github.com'): UpdateSource {
  checkURL(api);
  if (!/^[\w-]+\/[\w-][\w.-]*$/.test(repository)) throw new Error('请指定 owner/repo');
  return async signal => {
    const releases: Release[] = [];
    for (let page = 1; ; page++) {
      const response = await request(api + '/repos/' + repository + '/releases?per_page=100&page=' + page, signal);
      const list: GitHubRelease[] = await response.json();
      for (const release of list) {
        if (release.draft || release.prerelease) continue;
        const urls = new Map(release.assets.map(asset => [asset.name, asset.browser_download_url]));
        const manifest = urls.get('manifest.json');
        if (!manifest) continue;
        const items: UpdateItem[] = await (await request(manifest, signal)).json();
        for (const item of items) {
          const url = urls.get(item.file);
          if (url) releases.push({ item, url });
        }
      }
      if (!response.headers.get('link')?.includes('rel="next"')) return releases;
    }
  };
}
