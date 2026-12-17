import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { ConversationHistoryPanel } from '../src/components/ConversationHistoryDialog.tsx';
import { groupConversationMessagesByDate, type ConversationMessage } from '../src/dashboard/conversation-messages.ts';
import type { TeamMember } from '../src/dashboard/team.ts';

const member: TeamMember = {
  membershipId: 'member-cristian', name: 'Cristian', email: null, emailLabel: 'Sem e-mail cadastrado',
  roles: ['SELLER'], membershipStatus: 'ACTIVE', membershipStatusLabel: 'Ativo', roleLabel: 'Vendedor',
  assignmentStatus: 'ACTIVE', phone: { activePhoneE164: '+5511999990000', requestedPhoneE164: null, display: '+5511999990000', status: 'ACTIVE' },
  phoneStatusLabel: 'Ativo', lastUsageAt: null, lastUsedLabel: 'Sem registros',
};

const messages: ConversationMessage[] = [
  { id: '1', author: 'COLLABORATOR', content: 'Olá\nTenho uma dúvida.', sentAt: '2026-10-07T12:00:00.000Z' },
  { id: '2', author: 'AGENT', content: '*Claro*, Cristian.', sentAt: '2026-10-07T12:01:00.000Z' },
  { id: '3', author: 'AGENT', content: 'Mensagem de outra data.', sentAt: '2026-10-06T12:01:00.000Z' },
];

const panelActions = {
  onRetry() {}, onLoadOlder() {}, onJumpToDate() {}, onSearchChange() {}, onClose() {}, onRefresh() {}, refreshing: false,
};

test('history presentation identifies the selected collaborator and renders chronological text safely', () => {
  const html = renderToStaticMarkup(createElement(ConversationHistoryPanel, {
    member, groups: groupConversationMessagesByDate(messages, new Date('2026-10-07T18:00:00.000Z')),
    loading: false, error: null, hasOlder: false, loadingOlder: false, paginationError: null,
    ...panelActions, searchValue: '', hasIncompleteHistory: false, activeDateKey: '2026-10-07',
  }));
  assert.match(html, /Cristian/);
  assert.match(html, /data-message-id="1"[\s\S]*?Cristian/);
  assert.match(html, /Agent Ceruti/);
  assert.match(html, /Hoje, 07 de outubro/);
  assert.match(html, /data-selected-date="2026-10-07"/);
  assert.match(html, /font-bold/);
  assert.doesNotMatch(html, /Copiar mensagem|Copiar plano/);
  assert.match(html, /Filtro de data/);
  assert.match(html, /Buscar mensagem/);
  assert.doesNotMatch(html, /Datas encontradas nas mensagens carregadas/);
  assert.match(html, /mensagens carregadas/);
  assert.doesNotMatch(html, /Mensagem de outra data/);
  assert.match(html, /white-space:pre-wrap/);
  assert.match(html, /Olá\nTenho uma dúvida\./);
  assert.match(html, /md:grid-cols-\[270px_minmax\(0,1fr\)\]/);
  assert.match(html, /lg:grid-cols-\[310px_minmax\(0,1fr\)\]/);
  assert.match(html, /md:hidden/);
  assert.match(html, /overflow-wrap:anywhere/);
  assert.doesNotMatch(html, /conversationId|sessionId|sessões|Registro completo dos últimos 30 dias/);
  assert.doesNotMatch(html, /dangerouslySetInnerHTML/);
});

test('image history renders caption, loading and unavailable fallback without exposing media URLs', () => {
  const images: ConversationMessage[] = [
    { id: 'image-1', author: 'COLLABORATOR', messageType: 'IMAGE', content: null, caption: 'Foto da pastagem', mimeType: 'image/png', mediaUrl: '/dashboard/team/members/550e8400-e29b-41d4-a716-446655440001/conversation-messages/550e8400-e29b-41d4-a716-446655440002/media', sentAt: '2026-10-07T12:00:00.000Z' },
    { id: 'image-2', author: 'AGENT', messageType: 'IMAGE', content: null, caption: null, mimeType: null, mediaUrl: null, sentAt: '2026-10-07T12:01:00.000Z' },
  ];
  const html = renderToStaticMarkup(createElement(ConversationHistoryPanel, {
    member, groups: groupConversationMessagesByDate(images, new Date('2026-10-07T18:00:00.000Z')),
    loading: false, error: null, hasOlder: false, loadingOlder: false, paginationError: null,
    ...panelActions, searchValue: '', hasIncompleteHistory: false, activeDateKey: '2026-10-07',
    accessToken: 'test-token', organizationId: 'organization-1',
  }));
  assert.match(html, /Foto da pastagem/);
  assert.match(html, /h-40 w-56 max-w-full rounded-xl bg-slate-100/);
  assert.match(html, /Imagem indisponível/);
  assert.match(html, /Agent Ceruti/);
  assert.doesNotMatch(html, /test-token|conversation-messages\/.*\/media/);
});

test('history presentation has a skeleton, empty state, initial retry and pagination retry', () => {
  const loading = renderToStaticMarkup(createElement(ConversationHistoryPanel, {
    member, groups: [], loading: true, error: null, hasOlder: false, loadingOlder: false, paginationError: null,
    ...panelActions, searchValue: '', hasIncompleteHistory: false,
  }));
  assert.match(loading, /Carregando mensagens/);

  const empty = renderToStaticMarkup(createElement(ConversationHistoryPanel, {
    member, groups: [], loading: false, error: null, hasOlder: false, loadingOlder: false, paginationError: null,
    ...panelActions, searchValue: '', hasIncompleteHistory: false,
  }));
  assert.match(empty, /Nenhuma conversa registrada ainda/);

  const initialError = renderToStaticMarkup(createElement(ConversationHistoryPanel, {
    member, groups: [], loading: false, error: 'failed', hasOlder: false, loadingOlder: false, paginationError: null,
    ...panelActions, searchValue: '', hasIncompleteHistory: true,
  }));
  assert.match(initialError, /Não foi possível carregar o histórico\./);
  assert.match(initialError, /Tentar novamente/);

  const pageError = renderToStaticMarkup(createElement(ConversationHistoryPanel, {
    member, groups: groupConversationMessagesByDate(messages), loading: false, error: null, hasOlder: true, loadingOlder: false, paginationError: 'failed',
    ...panelActions, searchValue: '', hasIncompleteHistory: true, activeDateKey: '2026-10-07',
  }));
  assert.match(pageError, /Não foi possível carregar mensagens anteriores/);
  assert.match(pageError, /Carregar histórico completo/);
  assert.match(pageError, /Olá/);
  assert.match(pageError, /Exibindo as mensagens carregadas desta data/);
});

test('changing the selected date replaces the timeline with that date only and combines date then local search', () => {
  const groups = groupConversationMessagesByDate([
    ...messages,
    { id: '4', author: 'COLLABORATOR', content: 'Transportadora atrasou', sentAt: '2026-10-06T12:02:00.000Z' },
  ], new Date('2026-10-07T18:00:00.000Z'));
  const html = renderToStaticMarkup(createElement(ConversationHistoryPanel, {
    member, groups, loading: false, error: null, hasOlder: true, loadingOlder: false, paginationError: null,
    ...panelActions, searchValue: 'Transportadora', hasIncompleteHistory: true, activeDateKey: '2026-10-06',
  }));
  assert.match(html, /data-selected-date="2026-10-06"/);
  assert.match(html, /Transportadora/);
  assert.match(html, /atrasou/);
  assert.doesNotMatch(html, /Olá|Claro/);
  assert.match(html, /Limpar busca/);
  assert.match(html, /Carregar histórico completo/);
});

test('renders message HTML as escaped text without adding copy action to a regular Agent answer', () => {
  const maliciousContent = '<img src=x onerror=alert(1)> *Plano?*';
  const html = renderToStaticMarkup(createElement(ConversationHistoryPanel, {
    member,
    groups: groupConversationMessagesByDate([{ id: 'safe', author: 'AGENT', content: maliciousContent, sentAt: '2026-10-07T12:00:00.000Z' }]),
    loading: false, error: null, hasOlder: false, loadingOlder: false, paginationError: null,
    ...panelActions, searchValue: '', hasIncompleteHistory: false,
  }));
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /<img src=x/);
  assert.doesNotMatch(html, /Copiar mensagem|Copiar plano/);
});

test('renders transcribed audio with microphone indicator, transcription only and unavailable fallback', () => {
  const html = renderToStaticMarkup(createElement(ConversationHistoryPanel, {
    member,
    groups: groupConversationMessagesByDate([
      { id: 'audio', author: 'COLLABORATOR', messageType: 'AUDIO', content: null, transcription: 'Preço muito alto', conversationId: null, sentAt: '2026-10-07T12:00:00.000Z' },
      { id: 'audio-empty', author: 'AGENT', messageType: 'AUDIO', content: null, transcription: null, sentAt: '2026-10-07T12:01:00.000Z' },
    ]),
    loading: false, error: null, hasOlder: false, loadingOlder: false, paginationError: null,
    ...panelActions, searchValue: '', hasIncompleteHistory: false,
  }));
  assert.match(html, /aria-label="Áudio transcrito"/);
  assert.match(html, /Preço muito alto/);
  assert.match(html, /Transcrição indisponível/);
  assert.doesNotMatch(html, /content-audio-secret/);
  assert.doesNotMatch(html, /<audio|<video|<source/);
});

test('shows copy action only for a canonical Agent argumentation plan', () => {
  const plan = [
    '*Situação:* Cliente comparando propostas.',
    'Aqui estão as opções:',
    '*ARGUMENTO 1: Empatia + Valor*', '*1.* Primeira resposta.',
    '*ARGUMENTO 2: Segurança + Prova*', '*2.* Segunda resposta.',
    '*ARGUMENTO 3: Retorno + CTA*', '*3.* Terceira resposta.',
  ].join('\n');
  const planHtml = renderToStaticMarkup(createElement(ConversationHistoryPanel, {
    member, groups: groupConversationMessagesByDate([{ id: 'plan', author: 'AGENT', content: plan, sentAt: '2026-10-07T12:00:00.000Z' }]),
    loading: false, error: null, hasOlder: false, loadingOlder: false, paginationError: null,
    ...panelActions, searchValue: '', hasIncompleteHistory: false,
  }));
  const regularHtml = renderToStaticMarkup(createElement(ConversationHistoryPanel, {
    member, groups: groupConversationMessagesByDate([{ id: 'regular', author: 'AGENT', content: 'ARGUMENTO 1: este é um exemplo comum.', sentAt: '2026-10-07T12:00:00.000Z' }]),
    loading: false, error: null, hasOlder: false, loadingOlder: false, paginationError: null,
    ...panelActions, searchValue: '', hasIncompleteHistory: false,
  }));
  assert.match(planHtml, /Copiar plano/);
  assert.match(planHtml, /aria-label="Copiar plano de argumentação"/);
  assert.doesNotMatch(regularHtml, /Copiar plano/);
});

test('search across days shows the matching day and highlights the message while preserving a one-day timeline', () => {
  const datedMessages: ConversationMessage[] = [
    { id: 'today', author: 'COLLABORATOR', content: 'Conversa de hoje', sentAt: '2026-10-08T12:00:00.000Z' },
    { id: 'old', author: 'COLLABORATOR', content: 'O cliente adorou a ferramenta', sentAt: '2026-09-01T17:20:00.000Z' },
    { id: 'old-answer', author: 'AGENT', content: 'Fico feliz com isso.', sentAt: '2026-09-01T17:21:00.000Z' },
  ];
  const html = renderToStaticMarkup(createElement(ConversationHistoryPanel, {
    member, groups: groupConversationMessagesByDate(datedMessages, new Date('2026-10-08T18:00:00.000Z')),
    loading: false, error: null, hasOlder: true, loadingOlder: false, paginationError: null,
    ...panelActions, searchValue: 'cliente adorou', hasIncompleteHistory: true, activeDateKey: '2026-10-08',
  }));
  assert.match(html, /data-selected-date="2026-09-01"/);
  assert.match(html, /01\/09\/2026/);
  assert.match(html, /data-message-id="old" data-search-match="cliente adorou"/);
  assert.match(html, /<mark[^>]*>cliente adorou<\/mark>/);
  assert.match(html, /Fico feliz com isso/);
  assert.doesNotMatch(html, /Conversa de hoje/);
  assert.match(html, /Busca em mensagens e datas já carregadas/);

  const dateSearch = renderToStaticMarkup(createElement(ConversationHistoryPanel, {
    member, groups: groupConversationMessagesByDate(datedMessages, new Date('2026-10-08T18:00:00.000Z')),
    loading: false, error: null, hasOlder: true, loadingOlder: false, paginationError: null,
    ...panelActions, searchValue: '01 de setembro', hasIncompleteHistory: true, activeDateKey: '2026-10-08',
  }));
  assert.match(dateSearch, /data-selected-date="2026-09-01"/);
  assert.match(dateSearch, /O cliente adorou a ferramenta/);
  assert.doesNotMatch(dateSearch, /Conversa de hoje/);
});

test('date navigation pins today above older days and separates the previous dates', () => {
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const dateKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const html = renderToStaticMarkup(createElement(ConversationHistoryPanel, {
    member,
    groups: groupConversationMessagesByDate([
      { id: 'yesterday', author: 'COLLABORATOR', content: 'Mensagem anterior', sentAt: `${dateKey(yesterday)}T12:00:00` },
      { id: 'today', author: 'COLLABORATOR', content: 'Mensagem de hoje', sentAt: `${dateKey(today)}T12:00:00` },
    ], today),
    loading: false, error: null, hasOlder: false, loadingOlder: false, paginationError: null,
    ...panelActions, searchValue: '', hasIncompleteHistory: false, activeDateKey: dateKey(today),
  }));
  const nav = html.match(/<nav[^>]*aria-label="Ir para uma data"[^>]*>([\s\S]*?)<\/nav>/)?.[1] ?? '';
  assert.ok(nav.indexOf('Hoje,') < nav.indexOf('aria-label="Dias anteriores"'));
  assert.ok(nav.indexOf('aria-label="Dias anteriores"') < nav.indexOf('Ontem,'));
});

test('large conversation days render a bounded message window with accessible positions', () => {
  const manyMessages: ConversationMessage[] = Array.from({ length: 100 }, (_, index) => ({
    id: `message-${index}`,
    author: index % 2 ? 'AGENT' : 'COLLABORATOR',
    content: `Mensagem ${index}`,
    sentAt: `2026-10-07T${String(10 + Math.floor(index / 60)).padStart(2, '0')}:${String(index % 60).padStart(2, '0')}:00.000Z`,
  }));
  const html = renderToStaticMarkup(createElement(ConversationHistoryPanel, {
    member, groups: groupConversationMessagesByDate(manyMessages, new Date('2026-10-07T18:00:00.000Z')),
    loading: false, error: null, hasOlder: false, loadingOlder: false, paginationError: null,
    ...panelActions, searchValue: '', hasIncompleteHistory: false, activeDateKey: '2026-10-07',
  }));
  const mountedRows = html.match(/role="listitem" aria-posinset=/g) ?? [];
  assert.ok(mountedRows.length < 20);
  assert.match(html, /aria-setsize="100"/);
  assert.match(html, /data-message-index="0"/);
});

test('responsive presentation stacks controls on mobile and uses the date sidebar at desktop widths', () => {
  const source = readFileSync(new URL('../src/components/ConversationHistoryDialog.tsx', import.meta.url), 'utf8');
  assert.match(source, /md:grid-cols-\[270px_minmax\(0,1fr\)\]/);
  assert.match(source, /md:hidden/);
  assert.match(source, /min-w-0/);
  assert.match(source, /max-w-\[92%\]/);
  assert.doesNotMatch(source, /overflow-x-auto/);
});

test('history opens at the latest loaded message and shows an animated jump-to-latest control when scrolled up', () => {
  const source = readFileSync(new URL('../src/components/ConversationHistoryDialog.tsx', import.meta.url), 'utf8');
  assert.match(source, /const openingHistory = lastActiveDateRef\.current === ''[\s\S]*?timeline\.scrollTop = openingHistory \? timeline\.scrollHeight : 0/u);
  assert.match(source, /isConversationTimelineAwayFromLatest\(timeline\.scrollHeight, timeline\.clientHeight, timeline\.scrollTop\)/u);
  assert.match(source, /timeline\.scrollTo\(\{ top: timeline\.scrollHeight, behavior: reduceMotion \? 'auto' : 'smooth' \}\)/u);
  assert.match(source, /aria-label="Ir para mensagens mais recentes"/u);
  assert.match(source, /pendingSearchTargetRef\.current = \{ dateKey: selectedGroup\.dateKey, messageId: selectedMessages\[targetIndex\]\.id \}/u);
  assert.match(source, /conversationMessageScrollTop\(/u);
  assert.match(source, /if \(!target\) return/u);
  assert.match(source, /<motion\.button[\s\S]*?reduceMotion \? \{ opacity: 0 \} : \{ opacity: 0, y: 10, scale: 0\.94 \}/u);
});

test('Monitoring history launcher is bound to the selected membership and excludes the period from its request', () => {
  const source = readFileSync(new URL('../src/components/Monitoring.tsx', import.meta.url), 'utf8');
  assert.match(source, /Abrir histórico de conversas/);
  assert.match(source, /selectedMember\.membershipId/);
  assert.match(source, /<ConversationHistoryDialog[\s\S]*membershipId=\{selectedMember\.membershipId\}/);
  assert.doesNotMatch(source, /listConversationMessages\([^\n]*monitoringPeriod/);
});

test('the history dialog requests only membership scoped pages and closes through the shared accessible modal', () => {
  const source = readFileSync(new URL('../src/components/ConversationHistoryDialog.tsx', import.meta.url), 'utf8');
  assert.match(source, /ConversationHistoryDialogSession key=\{JSON\.stringify\(\[props\.organizationId, props\.membershipId\]\)\}/);
  assert.match(source, /listConversationMessages\(accessToken, organizationId, membershipId, \{ limit: 50/);
  assert.match(source, /dashboardKeys\.conversationMessages\(organizationId, membershipId, cursor\)/);
  assert.doesNotMatch(source, /automaticBackfillStartedRef|loadAllConversationMessagePages/);
  assert.match(source, /onLoadOlder=\{\(\) => void loadOlder\(\)\}/);
  assert.match(source, /dashboardDataCache\.remove\(dashboardKeys\.conversationMessages\(organizationId, membershipId\)\.slice\(0, 4\)\)/);
  assert.match(source, /new IntersectionObserver/);
  assert.match(source, /rootMargin: '320px 0px'/);
  assert.match(source, /<DashboardModal[\s\S]*variant="wide"/);
  assert.match(source, /onClose=\{onClose\}/);
});

test('Monitoring connects organization plan invalidations to a live history refresh while the modal is open', () => {
  const monitoring = readFileSync(new URL('../src/components/Monitoring.tsx', import.meta.url), 'utf8');
  const history = readFileSync(new URL('../src/components/ConversationHistoryDialog.tsx', import.meta.url), 'utf8');
  assert.match(monitoring, /shouldRefreshConversationHistory\(event, organizationId, historyOpen\)/);
  assert.match(monitoring, /refreshSignal=\{historyRefreshSignal\}/);
  assert.match(history, /refreshConversationMessagePages\(pagesRef\.current/);
  assert.match(history, /listConversationMessages\(accessToken, organizationId, membershipId/);
});
