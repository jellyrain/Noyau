import { existsSync, realpathSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { InvalidDraft, type ActionContext } from '@rain-noyau/extension-contract';
import { inside } from './pages';

export type LocalContext = Pick<ActionContext, 'directory' | 'page' | 'verificationPage'>;

export function localDirectory(configured: string, context: LocalContext, name: string) {
  const requested = resolve(configured);
  let ancestor = requested;
  while (!existsSync(ancestor)) {
    const parent = dirname(ancestor);
    if (parent === ancestor) throw new InvalidDraft(name + '目录不可用');
    ancestor = parent;
  }
  const path = join(realpathSync.native(ancestor), relative(ancestor, requested));
  for (const root of [context.directory, context.page, context.verificationPage]) {
    if (root && (inside(root, requested) || (existsSync(root) && inside(realpathSync.native(root), path)))) {
      throw new InvalidDraft('请将' + name + '放在资料目录和公开页面目录外');
    }
  }
  return path;
}
