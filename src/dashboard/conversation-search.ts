import { searchConversationGroupsAsync } from './conversation-messages';
import type { ConversationMessageDateGroup, ConversationSearchModel } from './conversation-messages';

type SearchWorkerResponse = {
  requestId: number;
  model?: ConversationSearchModel;
  error?: string;
};

type SearchWorkerClient = {
  worker: Worker;
  pending: Map<number, { resolve(model: ConversationSearchModel): void; reject(error: Error): void }>;
};

const workerClients = new WeakMap<ConversationMessageDateGroup[], SearchWorkerClient>();
let nextRequestId = 0;

function createSearchWorkerClient(groups: ConversationMessageDateGroup[]): SearchWorkerClient {
  const worker = new Worker(new URL('./conversation-search.worker.ts', import.meta.url), { type: 'module' });
  const client: SearchWorkerClient = { worker, pending: new Map() };
  worker.onmessage = (event: MessageEvent<SearchWorkerResponse>) => {
    const pending = client.pending.get(event.data.requestId);
    if (!pending) return;
    client.pending.delete(event.data.requestId);
    if (event.data.error || !event.data.model) {
      pending.reject(new Error(event.data.error ?? 'A busca não retornou resultados.'));
      return;
    }
    pending.resolve(event.data.model);
  };
  worker.onerror = (event) => {
    for (const pending of client.pending.values()) pending.reject(new Error(event.message || 'Falha ao iniciar a busca.'));
    client.pending.clear();
    worker.terminate();
    workerClients.delete(groups);
  };
  // The conversation dataset is cloned once, then reused for every query in this history session.
  worker.postMessage({ type: 'set-groups', groups });
  workerClients.set(groups, client);
  return client;
}

export function searchConversationGroupsOffThread(
  groups: ConversationMessageDateGroup[],
  query: string,
  signal?: AbortSignal,
): Promise<ConversationSearchModel> {
  if (typeof Worker === 'undefined') {
    return searchConversationGroupsAsync(groups, query, { signal });
  }

  let client = workerClients.get(groups);
  if (!client) client = createSearchWorkerClient(groups);
  const requestId = ++nextRequestId;

  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
      client!.pending.delete(requestId);
    };
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      callback();
    };
    const onAbort = () => finish(() => {
      client!.worker.postMessage({ type: 'cancel', requestId });
      const error = new Error('A busca foi cancelada.');
      error.name = 'AbortError';
      reject(error);
    });

    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    client!.pending.set(requestId, {
      resolve: (model) => finish(() => resolve(model)),
      reject: (error) => finish(() => reject(error)),
    });
    client!.worker.postMessage({ type: 'search', requestId, query });
  });
}

export function disposeConversationSearchWorker(groups: ConversationMessageDateGroup[]): void {
  const client = workerClients.get(groups);
  if (!client) return;
  workerClients.delete(groups);
  client.worker.terminate();
  for (const pending of client.pending.values()) {
    const error = new Error('A busca foi cancelada.');
    error.name = 'AbortError';
    pending.reject(error);
  }
  client.pending.clear();
}
