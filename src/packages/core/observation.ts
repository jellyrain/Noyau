import { randomUUID } from 'node:crypto';

export class ModuleObservation {
  revision = randomUUID();
  private waiters = new Set<() => void>();

  constructor(readonly operations: ReadonlySet<string>, readonly inputs: ReadonlySet<string> = new Set()) {}

  changed() {
    this.revision = randomUUID();
    for (const wake of this.waiters) wake();
  }

  async *changes(signal: AbortSignal) {
    while (!signal.aborted) {
      const revision = this.revision;
      yield;
      await this.wait(revision, signal, false);
    }
  }

  wait(since: string | null, signal: AbortSignal, poll = true) {
    if (since !== this.revision || signal.aborted) return;
    return new Promise<void>(resolve => {
      const wake = () => {
        clearTimeout(timer);
        this.waiters.delete(wake);
        signal.removeEventListener('abort', wake);
        resolve();
      };
      const timer = poll ? setTimeout(wake, 5_000) : undefined;
      this.waiters.add(wake);
      signal.addEventListener('abort', wake, { once: true });
    });
  }
}
