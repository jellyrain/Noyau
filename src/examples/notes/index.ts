import { join } from 'node:path';
import { homedir } from 'node:os';
import { readFileSync } from 'node:fs';
import type { ProductEntry } from '@rain-noyau/extension-contract';
import { createPushModule, type PushMessage } from '@rain-noyau/push';
import { createOneBotChannel } from '@rain-noyau/push-qq-onebot';
import { createThemeModule } from '@rain-noyau/theme';
import { noteModule } from './note-module';
import { deliveryModule, notesTransfer } from './transfer';
import { themes } from './themes';

export const defaultDirectory = join(homedir(), '.noyau', 'notes');

export function createNotesProduct(ui = 'vue', directory = defaultDirectory, oneBotConfig?: string): ProductEntry {
  if (ui !== 'vue' && ui !== 'react') throw new Error('笔记编辑器支持 vue 或 react');
  const modules = [noteModule, notesTransfer(directory), createThemeModule({ themes: Object.keys(themes), defaultTheme: 'light' })];
  const targets: PushMessage['target'][] = [];
  if (oneBotConfig) {
    const config = JSON.parse(readFileSync(oneBotConfig, 'utf8').replace(/^\uFEFF/, ''));
    if (!config?.user_id || !config.group_id) throw new Error('OneBot 示例配置需要 user_id 和 group_id');
    modules.push(createPushModule([createOneBotChannel(config)]));
    targets.push({ user_id: config.user_id }, { group_id: config.group_id });
  }
  modules.push({ ...deliveryModule, operations: { ...deliveryModule.operations, reminderTargets: () => targets } });
  return {
    page: join(__dirname, 'ui', ui),
    verificationPage: join(__dirname, 'ui', 'verification'),
    modules,
    managementAccess: { transfer: { import: 'local' } },
  };
}
