import { join } from 'node:path';
import { homedir } from 'node:os';
import type { ProductEntry } from '@rain-noyau/extension-contract';
import { noteModule } from './note-module';
import { deliveryModule, notesTransfer } from './transfer';

export const defaultDirectory = join(homedir(), '.noyau', 'notes');

export function createNotesProduct(ui = 'vue', directory = defaultDirectory): ProductEntry {
  if (ui !== 'vue' && ui !== 'react') throw new Error('笔记编辑器支持 vue 或 react');
  return {
    page: join(__dirname, 'ui', ui),
    verificationPage: join(__dirname, 'ui', 'verification'),
    modules: [noteModule, deliveryModule, notesTransfer(directory)],
  };
}
