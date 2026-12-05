import { callOperation } from '@rain-noyau/extension-contract/client';

export async function selectTheme(id: string): Promise<string> {
  return (await callOperation<string>('theme', 'select', id)).data;
}

export async function* watchTheme(signal: AbortSignal): AsyncGenerator<string> {
  let revision = '';
  let previous: string | undefined;
  while (!signal.aborted) {
    const query = revision ? '?since=' + encodeURIComponent(revision) : '';
    try {
      const response = await fetch('/api/modules/theme/current' + query, {
        cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
      });
      if (response.status === 404) return;
      if (response.status === 204) continue;
      if (!response.ok) throw new Error(response.statusText);
      const snapshot = await response.json();
      revision = snapshot.revision;
      if (!signal.aborted && previous !== snapshot.data) {
        previous = snapshot.data as string;
        yield previous;
      }
    } catch {
      if (signal.aborted) return;
      revision = '';
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
  }
}
