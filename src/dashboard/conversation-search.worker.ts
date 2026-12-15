import {
  searchConversationGroups,
  type ConversationMessageDateGroup,
  type ConversationSearchModel,
} from './conversation-messages';

type SearchRequest = {
  requestId: number;
  groups: ConversationMessageDateGroup[];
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

workerScope.onmessage = (event) => {
  const { requestId, groups, query } = event.data;
  try {
    workerScope.postMessage({ requestId, model: searchConversationGroups(groups, query) });
  } catch (error) {
    workerScope.postMessage({
      requestId,
      error: error instanceof Error ? error.message : 'Falha ao pesquisar o histórico.',
    });
  }
};
