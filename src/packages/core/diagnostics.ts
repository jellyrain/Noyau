import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { InvalidDraft, type ProductModule } from '@rain-noyau/extension-contract';
import { localDirectory } from './local-directory';

const { version } = require('../package.json') as { version: string };

export function createDiagnosticsModule({ directory }: { directory: string }): ProductModule {
  if (typeof directory !== 'string' || !directory.trim()) throw new Error('请指定诊断包目录');
  return {
    id: 'diagnostics',
    requires: ['tasks'],
    management: ['export'],
    operations: {},
    actions: {
      async export(input, context) {
        if (!context.readDiagnostics) throw new InvalidDraft('当前运行端不支持导出诊断包');
        const { plans, task, messages } = await context.readDiagnostics(input);
        const host = context.host === 'desktop' || context.host === 'server' ? context.host : null;
        const environment = { host, version };
        const report = { exportedAt: Date.now(), environment, plans, task, messages };
        const file = 'diagnostics-' + randomUUID() + '.json';
        try {
          const output = localDirectory(directory, context, '诊断包');
          mkdirSync(output, { recursive: true, mode: 0o700 });
          writeFileSync(join(output, file), JSON.stringify(report, null, 2), { flag: 'wx', mode: 0o600 });
        } catch (error) {
          if (error instanceof InvalidDraft) throw error;
          throw new InvalidDraft('无法写入诊断包，请检查目录、写入权限和剩余空间');
        }
        return { file };
      },
    },
  };
}
