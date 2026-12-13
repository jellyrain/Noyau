import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { readPackage } from './artifact';
import { bundleDesktop, type DesktopPackageOptions } from './bundle';
import { dependency } from '@rain-noyau/core/dist/pack';

export function packDesktop(options: DesktopPackageOptions) {
  const project = realpathSync(options.project);
  const framework = readPackage(dependency(project, '@rain-noyau/desktop')!);
  const version = framework.peerDependencies?.electron;
  if (!version) throw new Error('桌面框架未指定 Electron 版本');
  return bundleDesktop(options, { dist: join(dependency(project, 'electron')!, 'dist'), version });
}
