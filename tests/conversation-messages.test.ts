import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  copyConversationMessage,
  conversationMessageScrollTop,
  conversationVirtualRange,
  isConversationTimelineAwayFromLatest,
  filterConversationDateGroupsBySearch,
  filterConversationMessages,
  findNewConversationDateKeys,
  getConversationHistoryViewState,
  groupConversationMessagesByDate,
  loadAllConversationMessagePages,
  isArgumentationPlan,
  parseConversationText,
  searchConversationMessages,
  searchConversationGroupsAsync,
  setConversationHistoryViewState,
  mergeConversationMessagePages,
  orderConversationDateGroupsForNavigation,
  reconcileRefreshedConversationPages,
  parseConversationMessagesPage,
  refreshConversationMessagePages,
  scrollTopAfterPrepending,
  type ConversationMessagePage,
} from '../src/dashboard/conversation-messages.ts';
import { listConversationMessages } from '../src/auth/api.ts';
import { dashboardKeys } from '../src/dashboard/keys.ts';

const originalFetch = globalThis.fetch;

function message(id: string, author: 'COLLABORATOR' | 'AGENT', content: string, sentAt: string) {
  return { id, author, content, sentAt };
}

test.afterEach(() => { globalThis.fetch = originalFetch; });

test('parses both public conversation authors and normalizes legacy text messages', () => {
  const page = parseConversationMessagesPage({
    items: [
      message('a', 'COLLABORATOR', 'Olá', '2026-10-07T12:00:00.000Z'),
      { ...message('b', 'AGENT', 'Oi', '2026-10-07T12:01:00.000Z'), remoteJid: 'forbidden' },
    ],
    nextCursor: 'opaque-cursor',
  });
  assert.equal(page.items[0].author, 'COLLABORATOR');
  assert.equal(page.items[1].author, 'AGENT');
  assert.deepEqual(Object.keys(page.items[1]).sort(), ['author', 'content', 'id', 'messageType', 'sentAt']);
  assert.equal(page.nextCursor, 'opaque-cursor');
  assert.equal(page.items[0].messageType, 'TEXT');
});

test('parses legacy text and transcribed audio with nullable content and conversation id', () => {
  const page = parseConversationMessagesPage({
    items: [
      { ...message('legacy', 'COLLABORATOR', 'Olá', '2026-10-07T12:00:00.000Z'), conversationId: null },
      { id: 'audio', author: 'COLLABORATOR', messageType: 'AUDIO', content: null, transcription: 'Negociando sementes', conversationId: 'conversation-1', sentAt: '2026-10-07T12:01:00.000Z' },
      { id: 'audio-empty', author: 'AGENT', messageType: 'AUDIO', content: null, transcription: null, conversationId: null, sentAt: '2026-10-07T12:02:00.000Z' },
    ], nextCursor: null,
  });
  assert.equal(page.items[0].messageType, 'TEXT');
  assert.equal(page.items[0].content, 'Olá');
  assert.equal(page.items[0].conversationId, null);
  assert.equal(page.items[1].content, null);
  assert.equal(page.items[1].transcription, 'Negociando sementes');
  assert.equal(page.items[2].transcription, null);
});

test('parses images and keeps caption searchable without accepting unsafe media URLs', () => {
  const page = parseConversationMessagesPage({
    items: [{
      id: 'image', author: 'COLLABORATOR', messageType: 'IMAGE', content: null, transcription: null,
      caption: 'Foto da pastagem', mimeType: 'image/png',
      mediaUrl: '/dashboard/team/members/550e8400-e29b-41d4-a716-446655440001/conversation-messages/550e8400-e29b-41d4-a716-446655440002/media',
      sentAt: '2026-10-07T12:01:00.000Z',
    }], nextCursor: null,
  });
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0].caption, 'Foto da pastagem');
  assert.equal(searchConversationMessages(page.items, 'pastagem').length, 1);
  assert.equal(isArgumentationPlan(page.items[0]), false);
});

test('skips malformed individual records with a sanitized contract diagnostic', () => {
  const warnings: unknown[][] = [];
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => { warnings.push(args); };
  try {
    const page = parseConversationMessagesPage({
      items: [
        message('valid', 'COLLABORATOR', 'Olá', '2026-10-07T12:00:00.000Z'),
        { id: 'invalid', author: 'SYSTEM', content: 'secret payload', sentAt: 'bad date' },
      ], nextCursor: null,
    });
    assert.deepEqual(page.items.map(({ id }) => id), ['valid']);
    assert.equal(warnings.length, 1);
    assert.match(String(warnings[0]?.[0]), /1 registro/);
    assert.doesNotMatch(JSON.stringify(warnings), /secret payload/);
  } finally {
    console.warn = originalWarn;
  }
});

test('rejects an invalid page envelope while skipping an audio record with invalid transcription type', () => {
  assert.throws(() => parseConversationMessagesPage({ items: {}, nextCursor: null }));
  const warnings: unknown[][] = [];
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => { warnings.push(args); };
  try {
    const page = parseConversationMessagesPage({
    items: [{ id: 'audio', author: 'COLLABORATOR', messageType: 'AUDIO', content: null, transcription: 42, sentAt: '2026-10-07T12:00:00.000Z' }],
    nextCursor: null,
    });
    assert.deepEqual(page.items, []);
    assert.equal(warnings.length, 1);
  } finally {
    console.warn = originalWarn;
  }
});

test('requests one membership history page with bearer and tenant headers, without a Monitoring period', async () => {
  let captured: { url: string; headers: Headers } | undefined;
  globalThis.fetch = (async (input, init) => {
    captured = { url: String(input), headers: new Headers(init?.headers) };
    return Response.json({ ok: true, data: { items: [message('m1', 'COLLABORATOR', 'texto', '2026-10-07T12:00:00.000Z')], nextCursor: 'cursor-1' } });
  }) as typeof fetch;

  const result = await listConversationMessages('token', 'org-1', 'membership-1', { limit: 50 });
  assert.equal(captured?.url, '/dashboard/team/members/membership-1/conversation-messages?limit=50');
  assert.equal(captured?.headers.get('authorization'), 'Bearer token');
  assert.equal(captured?.headers.get('x-organization-id'), 'org-1');
  assert.equal(result.nextCursor, 'cursor-1');
});

test('surfaces an invalid HTTP history envelope as a contract error', async () => {
  globalThis.fetch = (async () => Response.json({ ok: true, data: { items: {}, nextCursor: null } })) as typeof fetch;
  await assert.rejects(
    listConversationMessages('token', 'org-1', 'membership-1'),
    /Resposta inválida do histórico de conversas/,
  );
});

test('merges cursor pages by stable id and chronological timestamp then id', () => {
  const pages: ConversationMessagePage[] = [
    { items: [message('b', 'AGENT', 'recente', '2026-10-07T12:00:00.000Z'), message('a', 'COLLABORATOR', 'igual', '2026-10-07T12:00:00.000Z')], nextCursor: 'older' },
    { items: [message('older', 'COLLABORATOR', 'antiga', '2026-10-06T12:00:00.000Z'), message('prior-same-day', 'COLLABORATOR', 'mesmo dia', '2026-10-07T11:00:00.000Z'), message('b', 'AGENT', 'duplicada', '2026-10-07T12:00:00.000Z')], nextCursor: null },
  ];
  assert.deepEqual(mergeConversationMessagePages(pages).map((item) => item.id), ['older', 'prior-same-day', 'a', 'b']);
  assert.equal(mergeConversationMessagePages(pages).at(-1)?.content, 'recente');
  const groupedPages = groupConversationMessagesByDate(mergeConversationMessagePages(pages));
  assert.equal(groupedPages.length, 2);
  assert.equal(groupedPages[1].messages.length, 3);
});

test('refreshes the loaded cursor chain so incoming and Agent messages appear without gaps or duplicates', async () => {
  const oldPages: ConversationMessagePage[] = [
    { items: [message('old-3', 'AGENT', 'Plano anterior', '2026-10-08T16:40:00.000Z')], nextCursor: 'old-boundary' },
    { items: [message('old-2', 'COLLABORATOR', 'Dúvida anterior', '2026-10-08T16:39:00.000Z')], nextCursor: null },
  ];
  const calls: Array<string | undefined> = [];
  const refreshed = await refreshConversationMessagePages(oldPages, async (cursor) => {
    calls.push(cursor);
    return cursor === undefined
      ? { items: [
        message('agent-new', 'AGENT', 'Plano enviado às 16h45', '2026-10-08T16:45:00.000Z'),
        message('collaborator-new', 'COLLABORATOR', 'Mensagem recebida às 16h44', '2026-10-08T16:44:00.000Z'),
        message('old-3', 'AGENT', 'Plano anterior', '2026-10-08T16:40:00.000Z'),
      ], nextCursor: 'new-boundary' }
      : { items: [
        message('old-2', 'COLLABORATOR', 'Dúvida anterior', '2026-10-08T16:39:00.000Z'),
      ], nextCursor: null };
  });

  assert.deepEqual(calls, [undefined, 'new-boundary']);
  assert.equal(refreshed.length, 2);
  assert.deepEqual(mergeConversationMessagePages(refreshed).map(({ id }) => id), ['old-2', 'old-3', 'collaborator-new', 'agent-new']);
});

test('loads every older cursor page in order when completing the conversation history', async () => {
  const calls: string[] = [];
  const pages = await loadAllConversationMessagePages([
    { items: [message('new', 'AGENT', 'Mais recente', '2026-10-08T16:40:00.000Z')], nextCursor: 'cursor-1' },
  ], async (cursor) => {
    calls.push(cursor);
    return cursor === 'cursor-1'
      ? { items: [message('middle', 'COLLABORATOR', 'Anterior', '2026-10-07T16:40:00.000Z')], nextCursor: 'cursor-2' }
      : { items: [message('old', 'COLLABORATOR', 'Mais antiga', '2026-10-06T16:40:00.000Z')], nextCursor: null };
  });
  assert.deepEqual(calls, ['cursor-1', 'cursor-2']);
  assert.equal(pages.length, 3);
  assert.equal(pages.at(-1)?.nextCursor, null);
});

test('rejects a repeated cursor while loading complete conversation history', async () => {
  await assert.rejects(loadAllConversationMessagePages([
    { items: [], nextCursor: 'cursor-1' },
  ], async () => ({ items: [], nextCursor: 'cursor-1' })), /paginação.*não avançou/u);
});

test('a delayed HTTP snapshot retains messages received while the refresh was in flight and deduplicates by id', () => {
  const staleSnapshot: ConversationMessagePage[] = [
    { items: [message('old', 'AGENT', 'Plano existente', '2026-10-08T16:40:00.000Z')], nextCursor: null },
  ];
  const stateAfterLiveEvent: ConversationMessagePage[] = [
    { items: [message('live-x', 'COLLABORATOR', 'Mensagem recebida', '2026-10-08T16:45:00.000Z'), staleSnapshot[0].items[0]], nextCursor: null },
  ];
  const reconciled = reconcileRefreshedConversationPages(staleSnapshot, stateAfterLiveEvent);

  assert.deepEqual(mergeConversationMessagePages(reconciled).map(({ id }) => id), ['old', 'live-x']);
  assert.deepEqual(reconciled.map(({ nextCursor }) => nextCursor), [null]);
});

test('groups loaded messages by local date with today, yesterday and Portuguese labels', () => {
  const groups = groupConversationMessagesByDate([
    message('today', 'COLLABORATOR', 'Hoje', '2026-10-07T15:00:00.000Z'),
    message('yesterday', 'AGENT', 'Ontem', '2026-10-06T15:00:00.000Z'),
    message('older', 'AGENT', 'Anterior', '2026-10-05T15:00:00.000Z'),
  ], new Date('2026-10-07T18:00:00.000Z'));
  assert.deepEqual(groups.map((group) => group.label), ['Hoje, 07 de outubro', 'Ontem, 06 de outubro', '05 de outubro de 2026']);
});

test('conversation date navigation puts today first then previous days from newest to oldest', () => {
  const groups = groupConversationMessagesByDate([
    message('older', 'AGENT', 'Anterior', '2026-10-05T15:00:00.000Z'),
    message('today', 'COLLABORATOR', 'Hoje', '2026-10-07T15:00:00.000Z'),
    message('yesterday', 'AGENT', 'Ontem', '2026-10-06T15:00:00.000Z'),
  ], new Date('2026-10-07T18:00:00.000Z'));
  assert.deepEqual(orderConversationDateGroupsForNavigation(groups, new Date('2026-10-07T18:00:00.000Z')).map((group) => group.dateKey), [
    '2026-10-07', '2026-10-06', '2026-10-05',
  ]);
});

test('finds unseen message dates outside the date being read and ignores duplicate IDs', () => {
  const previous = [message('old', 'COLLABORATOR', 'Mensagem anterior', '2026-10-07T12:00:00.000Z')];
  const refreshed = [
    previous[0],
    message('same-day-new', 'COLLABORATOR', 'Mais uma mensagem', '2026-10-07T12:10:00.000Z'),
    message('other-day-new', 'COLLABORATOR', 'Mensagem de outra data', '2026-10-08T09:00:00.000Z'),
    message('other-day-new', 'COLLABORATOR', 'Mensagem duplicada', '2026-10-08T09:00:00.000Z'),
  ];

  assert.deepEqual(findNewConversationDateKeys(previous, refreshed, '2026-10-07'), ['2026-10-08']);
});

test('history cache keys isolate organization, membership and cursor without a Monitoring period', () => {
  const latest = dashboardKeys.conversationMessages('org-1', 'member-1');
  assert.notDeepEqual(latest, dashboardKeys.conversationMessages('org-2', 'member-1'));
  assert.notDeepEqual(latest, dashboardKeys.conversationMessages('org-1', 'member-2'));
  assert.notDeepEqual(latest, dashboardKeys.conversationMessages('org-1', 'member-1', 'older-cursor'));
  assert.equal(latest.includes('7d'), false);
  assert.equal(latest.includes('15d'), false);
  assert.equal(latest.includes('30d'), false);
});

test('prepend offset retains the visible timeline anchor after older rows are inserted', () => {
  assert.equal(scrollTopAfterPrepending(240, 1_200, 1_800), 840);
  assert.equal(scrollTopAfterPrepending(0, 600, 600), 0);
});

test('virtual message range renders the viewport with bounded overscan and variable row sizes', () => {
  const offsets = [0, 80, 220, 310, 500, 640, 790, 910, 1_030, 1_180, 1_300];
  const range = conversationVirtualRange(offsets, 500, 220, 2);
  assert.deepEqual(range, { start: 1, end: 8, top: 80, bottom: 270 });
  assert.deepEqual(conversationVirtualRange([0], 0, 600), { start: 0, end: 0, top: 0, bottom: 0 });
});

test('search navigation centers the measured message and clamps near the timeline edges', () => {
  assert.equal(conversationMessageScrollTop(500, 600, 2_000, 100, 240, 120), 400);
  assert.equal(conversationMessageScrollTop(0, 600, 2_000, 100, 80, 120), 0);
  assert.equal(conversationMessageScrollTop(1_500, 600, 2_000, 100, 700, 120), 1_400);
});

test('latest-message control appears only when the timeline is more than 160px from its end', () => {
  assert.equal(isConversationTimelineAwayFromLatest(1_000, 400, 439), true);
  assert.equal(isConversationTimelineAwayFromLatest(1_000, 400, 440), false);
  assert.equal(isConversationTimelineAwayFromLatest(1_000, 400, 600), false);
});

test('parses WhatsApp and Markdown bold, preserves plain text and newlines, and leaves malformed or mathematical asterisks literal', () => {
  assert.deepEqual(parseConversationText('*ARGUMENTO 1: Empatia*'), [
    { text: 'ARGUMENTO 1: Empatia', bold: true },
  ]);
  assert.deepEqual(parseConversationText('**Situação:**'), [{ text: 'Situação:', bold: true }]);
  assert.deepEqual(parseConversationText('texto normal\nlinha 2'), [{ text: 'texto normal\nlinha 2' }]);
  assert.deepEqual(parseConversationText('a*b*c; 3 * 4; * inválido'), [{ text: 'a*b*c; 3 * 4; * inválido' }]);
  assert.deepEqual(parseConversationText('_itálico_ e __identificador__'), [
    { text: 'itálico', italic: true }, { text: ' e __identificador__' },
  ]);
  assert.deepEqual(parseConversationText('<img src=x onerror=alert(1)>'), [{ text: '<img src=x onerror=alert(1)>' }]);
});

test('filters exactly one loaded date and performs case insensitive local content search', () => {
  const loaded = [
    message('a', 'COLLABORATOR', 'Transportadora atrasou', '2026-10-07T12:00:00.000Z'),
    message('b', 'AGENT', 'Vou verificar', '2026-10-07T12:01:00.000Z'),
    message('c', 'AGENT', 'Outra transportadora', '2026-10-06T12:00:00.000Z'),
  ];
  assert.deepEqual(filterConversationMessages(loaded, '2026-10-07').map((item) => item.id), ['a', 'b']);
  assert.deepEqual(searchConversationMessages(filterConversationMessages(loaded, '2026-10-07'), 'TRANSPORTADORA').map((item) => item.id), ['a']);
  assert.deepEqual(searchConversationMessages(loaded, 'não existe'), []);
  assert.deepEqual(searchConversationMessages(loaded, '').map((item) => item.id), ['a', 'b', 'c']);
});

test('searches transcribed audio while retaining date filtering and chronological order', () => {
  const page = parseConversationMessagesPage({ items: [
    { id: 'later', author: 'COLLABORATOR', messageType: 'AUDIO', content: null, transcription: 'Preço alto', conversationId: null, sentAt: '2026-10-07T12:02:00.000Z' },
    { id: 'earlier', author: 'COLLABORATOR', messageType: 'TEXT', content: 'Olá', sentAt: '2026-10-07T12:00:00.000Z' },
  ], nextCursor: 'older' });
  const chronological = mergeConversationMessagePages([page]);
  assert.deepEqual(searchConversationMessages(chronological, 'PRECO alto').map(({ id }) => id), ['later']);
  assert.deepEqual(filterConversationMessages(chronological, '2026-10-07').map(({ id }) => id), ['earlier', 'later']);
  assert.equal(page.nextCursor, 'older');
});

test('copies the complete original message and reports clipboard failures', async () => {
  let copied = '';
  assert.equal(await copyConversationMessage('linha 1\n*marcador*', async (value) => { copied = value; }), true);
  assert.equal(copied, 'linha 1\n*marcador*');
  assert.equal(await copyConversationMessage('conteúdo', async () => { throw new Error('denied'); }), false);
});

test('retains selected date and local search per organization and membership in memory', () => {
  setConversationHistoryViewState('org-view-a', 'member-view', { dateKey: '2026-10-06', search: 'transportadora' });
  assert.deepEqual(getConversationHistoryViewState('org-view-a', 'member-view'), { dateKey: '2026-10-06', search: 'transportadora' });
  assert.equal(getConversationHistoryViewState('org-view-b', 'member-view'), undefined);
  assert.equal(getConversationHistoryViewState('org-view-a', 'other-member'), undefined);
});

test('searches messages and date labels across all loaded days', () => {
  const groups = groupConversationMessagesByDate([
    message('older', 'COLLABORATOR', 'O cliente adorou a ferramenta', '2026-09-01T17:20:00.000Z'),
    message('today', 'COLLABORATOR', 'Conversa de hoje', '2026-10-08T12:00:00.000Z'),
  ], new Date('2026-10-08T18:00:00.000Z'));
  assert.deepEqual(filterConversationDateGroupsBySearch(groups, 'cliente adorou').map((group) => group.dateKey), ['2026-09-01']);
  assert.deepEqual(filterConversationDateGroupsBySearch(groups, '01 de setembro').map((group) => group.dateKey), ['2026-09-01']);
  assert.deepEqual(filterConversationDateGroupsBySearch(groups, '01/09/2026').map((group) => group.dateKey), ['2026-09-01']);
  assert.deepEqual(filterConversationDateGroupsBySearch(groups, '').map((group) => group.dateKey), ['2026-09-01', '2026-10-08']);
});

test('searches large conversation histories in batches and yields to the event loop', async () => {
  let yields = 0;
  const messages = Array.from({ length: 105 }, (_, index) => message(
    `bulk-${index}`, 'COLLABORATOR', 'banana', '2026-10-07T12:00:00.000Z',
  ));
  const groups = groupConversationMessagesByDate(messages, new Date('2026-10-08T18:00:00.000Z'));
  const result = await searchConversationGroupsAsync(groups, 'a', {
    batchSize: 10,
    yieldToEventLoop: async () => { yields += 1; },
  });

  assert.equal(result.query, 'a');
  assert.equal(result.totalOccurrences, 315);
  assert.equal(result.matches.length, 105);
  assert.equal(result.matchCounts.get(groups[0].dateKey), 105);
  assert.deepEqual(result.availableGroups.map((group) => group.dateKey), [groups[0].dateKey]);
  assert.ok(yields >= 10);
});

test('cancels an outdated batched conversation search between chunks', async () => {
  const controller = new AbortController();
  const groups = groupConversationMessagesByDate(Array.from({ length: 40 }, (_, index) => message(
    `cancel-${index}`, 'COLLABORATOR', 'banana', '2026-10-07T12:00:00.000Z',
  )), new Date('2026-10-08T18:00:00.000Z'));

  await assert.rejects(searchConversationGroupsAsync(groups, 'a', {
    batchSize: 5,
    signal: controller.signal,
    yieldToEventLoop: async () => { controller.abort(); },
  }), (error: unknown) => error instanceof Error && error.name === 'AbortError');
});

test('identifies only an Agent message with the full canonical three-argument plan structure', () => {
  const plan = message('plan', 'AGENT', [
    '*Situação:* Cliente comparando propostas.',
    'Aqui estão três alternativas:',
    '*ARGUMENTO 1: Empatia + Valor*', '*1.* Primeira resposta.',
    '*ARGUMENTO 2: Segurança + Prova*', '*2.* Segunda resposta.',
    '*ARGUMENTO 3: Retorno + CTA*', '*3.* Terceira resposta.',
  ].join('\n'), '2026-10-08T12:00:00.000Z');
  assert.equal(isArgumentationPlan(plan), true);
  assert.equal(isArgumentationPlan(message('answer', 'AGENT', 'ARGUMENTO 1: posso ajudar com isso.', '2026-10-08T12:00:00.000Z')), false);
  assert.equal(isArgumentationPlan(message('collaborator', 'COLLABORATOR', plan.content, plan.sentAt)), false);
});
