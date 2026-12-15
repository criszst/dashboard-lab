import { searchConversationGroupsAsync } from './conversation-messages';
import type { ConversationMessageDateGroup, ConversationSearchModel } from './conversation-messages';

let nextRequestId = 0;

export function searchConversationGroupsOffThread(
  groups: ConversationMessageDateGroup[],
  query: string,
  signal?: AbortSignal,
): Promise<ConversationSearchModel> {
  if (typeof Worker === 'undefined') {
    return searchConversationGroupsAsync(groups, query, { signal });
  }

  return new Promise((resolve, reject) => {
    const requestId = ++nextRequestId;
    const worker = new Worker(new URL('./conversation-search.worker.ts', import.meta.url), { type: 'module' });
    let settled = false;

    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
      worker.terminate();
    };
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      callback();
    };
    const onAbort = () => finish(() => {
      const error = new Error('A busca foi cancelada.');
      error.name = 'AbortError';
      reject(error);
    });

    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    worker.onmessage = (event: MessageEvent<{ requestId: number; model?: ConversationSearchModel; error?: string }>) => {
      if (event.data.requestId !== requestId) return;
      if (event.data.error || !event.data.model) {
        finish(() => reject(new Error(event.data.error ?? 'A busca não retornou resultados.')));
        return;
      }
      finish(() => resolve(event.data.model!));
    };
    worker.onerror = (event) => finish(() => reject(new Error(event.message || 'Falha ao iniciar a busca.')));
    worker.postMessage({ requestId, groups, query });
  });
}
