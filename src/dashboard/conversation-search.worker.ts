import {
  searchConversationGroupsAsync,
  type ConversationMessageDateGroup,
  type ConversationSearchModel,
} from './conversation-messages';

type SearchRequest =
  | {
    type: 'set-groups';
    groups: ConversationMessageDateGroup[];
  }
  | {
    type: 'cancel';
    requestId: number;
  }
  | {
    type: 'search';
    requestId: number;
    query: string;
  };

type SearchResponse = {
  requestId: number;
  model?: ConversationSearchModel;
  error?: string;
};

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<SearchRequest>) => void) | null;
  postMessage: (message: SearchResponse) => void;
};

let groups: ConversationMessageDateGroup[] = [];
let activeRequestId: number | null = null;
let activeController: AbortController | null = null;

workerScope.onmessage = (event) => {
  const request = event.data;
  if (request.type === 'set-groups') {
    activeController?.abort();
    activeController = null;
    activeRequestId = null;
    groups = request.groups;
    return;
  }
  if (request.type === 'cancel') {
    if (request.requestId === activeRequestId) activeController?.abort();
    return;
  }

  activeController?.abort();
  const controller = new AbortController();
  activeController = controller;
  activeRequestId = request.requestId;
  void searchConversationGroupsAsync(groups, request.query, { signal: controller.signal })
    .then((model) => {
      if (activeRequestId === request.requestId) workerScope.postMessage({ requestId: request.requestId, model });
    })
    .catch((error: unknown) => {
      if (activeRequestId !== request.requestId || (error instanceof Error && error.name === 'AbortError')) return;
      workerScope.postMessage({
        requestId: request.requestId,
        error: error instanceof Error ? error.message : 'Falha ao pesquisar o histórico.',
      });
    })
    .finally(() => {
      if (activeRequestId === request.requestId) {
        activeRequestId = null;
        activeController = null;
      }
    });
};
