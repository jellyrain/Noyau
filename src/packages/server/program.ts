import { statSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import type { HostProduct, UpgradeDeclaration } from '@rain-noyau/core';
import { readPackage } from '@rain-noyau/core/dist/artifact';
import { serve } from './index';

export function loadServerProduct(app: string, directory: string, args: string[]) {
  const pkg = readPackage(app);
  if (!pkg.entry || pkg.nodeVersion !== process.versions.node || pkg.arch !== process.arch) {
    throw new Error('Server 入口或实际 Node.js 版本、架构与发布包不符');
  }
  const product: HostProduct & { upgrade: UpgradeDeclaration } = require(join(app, pkg.entry))(directory, args);
  if (product.upgrade?.version !== pkg.version) throw new Error('程序版本与升级声明不符');
  return { productName: pkg.productName, product };
}

async function main() {
  const [mode, directory, port, upgradeId, ...args] = process.argv.slice(2);
  const { productName, product } = loadServerProduct(process.argv[1], directory, args);
  const dataVersion = product.migration?.version ?? 1;
  if (mode === 'inspect') {
    writeSync(3, JSON.stringify({ dataVersion, timeoutMs: product.upgrade.timeoutMs }));
    return;
  }
  if (mode !== 'serve' || !process.connected) throw new Error('请从原 serve 命令启动');
  let server: Awaited<ReturnType<typeof serve>> | undefined;
  let closing: Promise<void> | undefined;
  function stop() {
    if (!server) process.exit(0);
    closing ??= server.close().then(() => {
      console.log('已停服');
      if (process.connected) process.disconnect();
    });
  }
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  process.on('disconnect', stop);
  process.on('message', (message: { stop?: boolean }) => { if (message?.stop) stop(); });
  const command = join(process.argv[1], '../..', process.platform === 'win32' ? 'update.cmd' : 'update');
  server = await serve(product, directory, Number(port), {
    upgradeId,
    canUpdateInPlace(name, version) {
      return name === productName && version === product.upgrade.version &&
        !!statSync(command, { throwIfNoEntry: false })?.isFile();
    },
  });
  console.log(`${productName} ${product.upgrade.version} · Node.js ${process.versions.node} · ${process.arch}`);
  console.log(`${upgradeId ? '升级成功' : '启动完成'}，资料目录 ${directory}，资料版本 v${dataVersion}。`);
  console.log(server.url);
}

if (require.main === module) main().catch(error => {
  writeSync(2, String(error) + '\n');
  process.exit(1);
});
