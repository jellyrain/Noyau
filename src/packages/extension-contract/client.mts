import { operationOutcomeHeader, type Json } from './index.js';

export class OperationError extends Error {
  constructor(readonly status: number, message: string, private readonly explicitlyRejected = false) { super(message); }

  get rejected() {
    return this.explicitlyRejected || (this.status >= 400 && this.status < 500);
  }
}

function operationPath(module: string, operation: string) {
  return '/api/modules/' + encodeURIComponent(module) + '/' + encodeURIComponent(operation);
}

async function readResponse(response: Response) {
  if (!response.ok) {
    throw new OperationError(response.status, await response.text() || response.statusText,
      response.headers.get(operationOutcomeHeader) === 'rejected');
  }
  return response.json();
}

export async function callOperation<Result extends Json = Json>(
  module: string, operation: string, input: Json = null,
): Promise<{ data: Result; version: string }> {
  const response = await fetch(operationPath(module, operation), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
  });
  return readResponse(response);
}

function waitForReconnect(signal: AbortSignal) {
  return new Promise<void>(resolve => {
    const timer = setTimeout(resume, 1000);
    function resume() {
      clearTimeout(timer);
      signal.removeEventListener('abort', resume);
      globalThis.removeEventListener?.('online', resume);
      resolve();
    }
    signal.addEventListener('abort', resume, { once: true });
    globalThis.addEventListener?.('online', resume, { once: true });
  });
}

async function readSnapshot(url: string, signal: AbortSignal) {
  const connection = new AbortController();
  const disconnect = () => connection.abort();
  globalThis.addEventListener?.('offline', disconnect);
  try {
    const request = AbortSignal.any([signal, connection.signal, AbortSignal.timeout(15_000)]);
    const response = await fetch(url, { cache: 'no-store', signal: request });
    if (response.status === 204) return;
    const snapshot = await readResponse(response);
    request.throwIfAborted();
    return snapshot;
  } finally {
    globalThis.removeEventListener?.('offline', disconnect);
  }
}

export async function* watchOperation<Result extends Json = Json>(
  module: string, operation: string, signal: AbortSignal, input: Json = null,
): AsyncGenerator<Result> {
  const path = operationPath(module, operation);
  const query = new URLSearchParams();
  if (input !== null) query.set('input', JSON.stringify(input));
  while (!signal.aborted) {
    const url = query.size ? path + '?' + query : path;
    let snapshot;
    try {
      snapshot = await readSnapshot(url, signal);
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof OperationError && error.status < 500) throw error;
      query.delete('since');
      await waitForReconnect(signal);
      continue;
    }
    if (!snapshot) continue;
    query.set('since', snapshot.revision);
    if (!signal.aborted) yield snapshot.data;
  }
}
