import type { DirectoryLock } from './directory-lock';

export interface PortableOptions {
  choose?(change: { previous: string; directory: string; paused: boolean }): 'original' | 'copy' | 'resume' | undefined;
}

export function pausePortableWork(directory: string, { journal }: DirectoryLock, portable?: PortableOptions) {
  if (portable) {
    journal.exec(`CREATE TABLE IF NOT EXISTS portable (
      id INTEGER PRIMARY KEY CHECK(id = 1), directory TEXT NOT NULL, paused INTEGER NOT NULL)`);
    journal.prepare('INSERT OR IGNORE INTO portable VALUES (1, ?, 0)').run(directory);
  } else if (!journal.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'portable'").get()) return false;
  const row = journal.prepare('SELECT directory, paused FROM portable WHERE id = 1').get();
  if (!row || typeof row.directory !== 'string') throw new Error('无法核对便携资料目录');
  const moved = directory !== row.directory;
  const paused = !!row.paused;
  if (!moved && !paused) return false;
  const choice = portable?.choose?.({ previous: row.directory, directory, paused });
  if (moved ? choice !== 'original' && choice !== 'copy' : choice !== 'resume') return true;
  const pause = choice === 'copy' || (moved && paused);
  journal.prepare('UPDATE portable SET directory = ?, paused = ? WHERE id = 1').run(directory, Number(pause));
  return pause;
}
