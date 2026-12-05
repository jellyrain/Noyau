import { randomUUID } from 'node:crypto';

export class ModuleObservation {
  revision = randomUUID();
  private waiters = new Set<() => void>();

  constructor(readonly operations: ReadonlySet<string>) {}

  changed() {
    this.revision = randomUUID();
    for (const wake of this.waiters) wake();
  }

  wait(since: string | null, signal: AbortSignal) {
    if (since !== this.revision || signal.aborted) return;
    return new Promise<void>(resolve => {
      const wake = () => {
        clearTimeout(timer);
        this.waiters.delete(wake);
        signal.removeEventListener('abort', wake);
        resolve();
      };
      const timer = setTimeout(wake, 5_000);
      this.waiters.add(wake);
      signal.addEventListener('abort', wake, { once: true });
    });
  }
}
