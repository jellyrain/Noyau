import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { launchProduct, prepareProductUpdate, type CandidateInfo, type ProductLauncher } from '@rain-noyau/core/dist/launcher';
import { platform, productVersion, readPackage, sha256 } from '@rain-noyau/core/dist/artifact';

const installation = __dirname;
const target: { product: string; directory: string } = require('./server.json');
const windows = platform === 'windows';
const node = windows ? 'node.exe' : 'node';
const format = windows ? 'zip' : 'tar.gz';

function serverUpdate(manifest: string, args: string[]): NonNullable<ProductLauncher['update']> {
  let current: string;
  let item: { file: string; version: string; nodeVersion: string; noyauVersion: string; sha256: string };
  return {
    load(program, directory) {
      const app = join(program, 'app');
      const { loadServerProduct }: typeof import('./program') = require(app);
      const { productName, product } = loadServerProduct(app, directory, args);
      if (productName !== target.product) throw new Error('当前程序与产品不符');
      current = product.upgrade.version;
      return product;
    },
    download(cache) {
      const items = JSON.parse(readFileSync(manifest, 'utf8'));
      item = items.find((entry: Record<string, unknown>) => entry.product === target.product &&
        entry.runtime === 'server' && entry.platform === platform && entry.arch === process.arch && entry.format === format);
      if (!item || typeof item.version !== 'string' || !productVersion.test(item.version) || item.version === current ||
          item.file !== `${target.product}-${item.version}-server-${platform}-${process.arch}.${format}`) {
        throw new Error('更新包与产品、版本、运行端、平台、架构或格式不符');
      }
      const file = join(cache, item.file);
      copyFileSync(join(dirname(manifest), item.file), file);
      if (sha256(file) !== item.sha256) throw new Error('更新包 SHA-256 校验失败');
    },
    unpack(cache, candidate) {
      const stage = mkdtempSync(join(cache, 'unpack-'));
      const root = join(stage, target.product);
      const tar = windows ? join(process.env.SystemRoot!, 'System32/tar.exe') : '/usr/bin/tar';
      const compression = windows ? [] : ['--use-compress-program=/usr/bin/gzip'];
      execFileSync(tar, [...compression, '-xf', relative(stage, join(cache, item.file)),
        target.product + '/current', target.product + '/' + node], { cwd: stage });
      const app = join(root, 'current/app');
      const pkg = readPackage(app);
      if (!pkg.entry || pkg.productName !== target.product || pkg.version !== item.version || pkg.platform !== platform ||
          pkg.arch !== process.arch || pkg.nodeVersion !== item.nodeVersion || pkg.directory !== target.directory ||
          readPackage(join(app, 'node_modules/@rain-noyau/server')).version !== item.noyauVersion) {
        throw new Error('更新包中的程序与产品、平台或运行时不匹配');
      }
      renameSync(app, join(candidate, 'app'));
      renameSync(join(root, node), join(candidate, node));
    },
    async inspect(program, directory) {
      const startupTimeoutMs = 30000;
      const result = spawnSync(join(program, node), [join(program, 'app'), 'inspect', directory, '', '', ...args], {
        stdio: ['ignore', 'inherit', 'inherit', 'pipe'], timeout: startupTimeoutMs, killSignal: 'SIGKILL',
      });
      if (result.status !== 0 || !result.output[3]) throw new Error('无法使用配套的 Node.js 读取产品升级声明');
      const info: CandidateInfo = JSON.parse(result.output[3].toString());
      return { ...info, startupTimeoutMs };
    },
  };
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'update') {
    const manifest = args.shift();
    if (!manifest) throw new Error('请指定可信的更新清单 manifest.json');
    await prepareProductUpdate(installation, serverUpdate(resolve(manifest), args));
    console.log('新版已准备好，服务保持停止。请用原 serve 命令启动。');
    return;
  }
  if (command !== 'serve') throw new Error('请使用 serve 或 update');
  const directory = args[0] && !args[0].startsWith('--') ? args.shift()! : join(homedir(), target.directory);
  const port = args[0] && !args[0].startsWith('--') ? args.shift()! : '3210';
  const stop = new AbortController();
  process.on('SIGINT', () => stop.abort());
  process.on('SIGTERM', () => stop.abort());
  process.exitCode = await launchProduct({
    installation, directory, signal: stop.signal,
    command(program, data, id) {
      const runtime = join(program, node);
      return [existsSync(runtime) ? runtime : process.execPath, join(program, 'app'), 'serve', data, port, id ?? '', ...args];
    },
  });
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
