import { lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { app, dialog } from 'electron';
import type { PortableOptions } from '@rain-noyau/core';

export function preparePortable(installation: string, profile: string) {
  const root = dirname(realpathSync.native(installation));
  const directory = join(root, 'data');
  const runtime = join(root, 'runtime');
  if (!lstatSync(directory).isDirectory() || !lstatSync(runtime).isDirectory()) {
    throw new Error('请检查便携目录中的资料和运行文件目录');
  }
  function folder(name: string) {
    const path = join(runtime, name);
    mkdirSync(path, { recursive: true });
    if (!lstatSync(path).isDirectory()) throw new Error('便携运行目录不能是链接：' + path);
    return path;
  }
  const browser = folder(profile);
  app.setPath('userData', browser);
  app.setPath('sessionData', browser);
  app.setPath('temp', folder('temp'));
  app.setPath('downloads', folder('downloads'));
  app.setPath('crashDumps', folder('crashes'));
  app.setAppLogsPath(folder('logs'));
  return directory;
}

export const portable: PortableOptions = {
  choose({ previous, directory, paused }) {
    if (previous === directory) {
      const choice = dialog.showMessageBoxSync({
        type: 'warning', message: '此副本的后台工作已暂停',
        detail: '启用后会继续已受理的任务、补跑到期计划并投递待发消息。请先核对是否与其他目录重复。',
        buttons: ['保持暂停', '启用后台工作'], defaultId: 0, cancelId: 0,
      });
      return choice === 1 ? 'resume' : undefined;
    }
    const choice = dialog.showMessageBoxSync({
      type: 'question', message: '便携目录的位置已改变',
      detail: `原资料目录：${previous}\n当前目录：${directory}\n` +
        (paused ? '此副本原已暂停，移动后仍保持暂停。' : '继续使用原资料会补跑任务并发送待发消息。') +
        '作为副本打开或稍后决定时，后台工作暂停。',
      buttons: ['继续使用原资料', '作为副本打开', '稍后决定'], defaultId: 2, cancelId: 2,
    });
    return choice === 0 ? 'original' : choice === 1 ? 'copy' : undefined;
  },
};
