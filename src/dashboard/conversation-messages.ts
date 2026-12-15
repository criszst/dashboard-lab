export type ConversationMessageAuthor = 'COLLABORATOR' | 'AGENT';
export type ConversationMessageType = 'TEXT' | 'AUDIO' | 'IMAGE';

export interface ConversationMessage {
  id: string;
  author: ConversationMessageAuthor;
  messageType?: ConversationMessageType;
  content: string | null;
  transcription?: string | null;
  caption?: string | null;
  mimeType?: 'image/jpeg' | 'image/png' | 'image/webp' | null;
  mediaUrl?: string | null;
  conversationId?: string | null;
  sentAt: string;
}

export function conversationMessageText(message: ConversationMessage): string {
  return message.messageType === 'IMAGE' ? message.caption ?? ''
    : message.messageType === 'AUDIO' ? message.transcription ?? '' : message.content ?? '';
}

export interface ConversationMessagePage {
  items: ConversationMessage[];
  nextCursor: string | null;
}

export async function refreshConversationMessagePages(
  loadedPages: readonly ConversationMessagePage[],
  loadPage: (cursor?: string) => Promise<ConversationMessagePage>,
): Promise<ConversationMessagePage[]> {
  const pageLimit = Math.max(1, loadedPages.length);
  const refreshed: ConversationMessagePage[] = [];
  let cursor: string | undefined;

  for (let index = 0; index < pageLimit; index += 1) {
    const page = await loadPage(cursor);
    refreshed.push(page);
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }

  return refreshed;
}

export async function loadAllConversationMessagePages(
  loadedPages: readonly ConversationMessagePage[],
  loadPage: (cursor: string) => Promise<ConversationMessagePage>,
  maxPages = 500,
): Promise<ConversationMessagePage[]> {
  const pages = [...loadedPages];
  const seenCursors = new Set<string>();
  let cursor = pages.at(-1)?.nextCursor ?? null;
  while (cursor) {
    if (seenCursors.has(cursor) || pages.length >= maxPages) {
      throw new Error('A paginação do histórico de conversas não avançou.');
    }
    seenCursors.add(cursor);
    const page = await loadPage(cursor);
    pages.push(page);
    cursor = page.nextCursor;
  }
  return pages;
}

/** Preserve append-only messages that arrived while a snapshot request was in flight. */
export function reconcileRefreshedConversationPages(
  snapshotPages: readonly ConversationMessagePage[],
  currentPages: readonly ConversationMessagePage[],
): ConversationMessagePage[] {
  if (snapshotPages.length === 0) return [...currentPages];
  const snapshotIds = new Set(mergeConversationMessagePages(snapshotPages).map((message) => message.id));
  const arrivedDuringRefresh = mergeConversationMessagePages(currentPages)
    .filter((message) => !snapshotIds.has(message.id));
  if (arrivedDuringRefresh.length === 0) return [...snapshotPages];
  return [
    { ...snapshotPages[0], items: [...snapshotPages[0].items, ...arrivedDuringRefresh] },
    ...snapshotPages.slice(1),
  ];
}

export interface ConversationMessageDateGroup {
  dateKey: string;
  label: string;
  messages: ConversationMessage[];
}

export interface ConversationTextSegment {
  text: string;
  bold?: boolean;
  italic?: boolean;
}

export interface ConversationHistoryViewState {
  dateKey: string;
  search: string;
}

const historyViewState = new Map<string, ConversationHistoryViewState>();

function historyViewStateKey(organizationId: string, membershipId: string): string {
  return JSON.stringify([organizationId, membershipId]);
}

export function getConversationHistoryViewState(organizationId: string, membershipId: string): ConversationHistoryViewState | undefined {
  return historyViewState.get(historyViewStateKey(organizationId, membershipId));
}

export function setConversationHistoryViewState(organizationId: string, membershipId: string, state: ConversationHistoryViewState): void {
  historyViewState.set(historyViewStateKey(organizationId, membershipId), state);
}

function isWordCharacter(value: string | undefined): boolean {
  return Boolean(value && /[\p{L}\p{N}]/u.test(value));
}

function hasFormattingBoundary(source: string, start: number, end: number): boolean {
  return !isWordCharacter(source[start - 1]) && !isWordCharacter(source[end]);
}

function validFormattedText(value: string): boolean {
  return /[\p{L}]/u.test(value) && value.length > 0 && !/^\s|\s$/u.test(value);
}

/** Parses only balanced WhatsApp bold/italic markers. React renders returned text as text nodes. */
export function parseConversationText(source: string): ConversationTextSegment[] {
  const segments: ConversationTextSegment[] = [];
  let plain = '';
  let index = 0;
  const flushPlain = () => {
    if (plain) segments.push({ text: plain });
    plain = '';
  };

  while (index < source.length) {
    const marker = source.startsWith('**', index) ? '**'
      : source[index] === '*' || source[index] === '_' ? source[index]
        : '';
    if (!marker || source[index - 1] === '\\'
      || (marker === '_' && (source[index + 1] === '_' || source[index - 1] === '_'))) {
      plain += source[index];
      index += 1;
      continue;
    }

    const close = source.indexOf(marker, index + marker.length);
    if (close < 0 || source[close - 1] === '\\') {
      plain += source[index];
      index += 1;
      continue;
    }
    const value = source.slice(index + marker.length, close);
    const end = close + marker.length;
    const numberedListMarker = marker === '*' && /^\d+\.\s*$/u.test(value);
    const formattedValue = numberedListMarker ? value.trimEnd() : value;
    const trailingWhitespace = numberedListMarker ? value.slice(formattedValue.length) : '';
    const valid = (numberedListMarker || validFormattedText(value)) && hasFormattingBoundary(source, index, end);
    if (!valid) {
      plain += source[index];
      index += 1;
      continue;
    }

    flushPlain();
    segments.push({ text: formattedValue, ...(marker === '_' ? { italic: true } : { bold: true }) });
    if (trailingWhitespace) segments.push({ text: trailingWhitespace });
    index = end;
  }

  flushPlain();
  return segments.length ? segments : [{ text: '' }];
}

export function filterConversationMessages(messages: readonly ConversationMessage[], dateKey: string): ConversationMessage[] {
  return messages.filter((message) => localDateKey(new Date(message.sentAt)) === dateKey);
}

function normalizeHistorySearchText(value: string): string {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('pt-BR').trim();
}

export function searchConversationMessages(messages: readonly ConversationMessage[], query: string): ConversationMessage[] {
  const normalizedQuery = normalizeHistorySearchText(query);
  if (!normalizedQuery) return [...messages];
  return messages.filter((message) => normalizeHistorySearchText(conversationMessageText(message)).includes(normalizedQuery));
}

export interface ConversationSearchModel {
  query: string;
  availableGroups: ConversationMessageDateGroup[];
  messageIdsByDate: Map<string, Set<string>>;
  matchCounts: Map<string, number>;
  matches: Array<{ dateKey: string; messageId: string; messageIndex: number; count: number }>;
  totalOccurrences: number;
}

export interface ConversationSearchOptions {
  signal?: AbortSignal;
  batchSize?: number;
  yieldToEventLoop?: () => Promise<void>;
}

function throwIfSearchAborted(signal?: AbortSignal) {
  if (!signal?.aborted) return;
  const error = new Error('A busca foi cancelada.');
  error.name = 'AbortError';
  throw error;
}

function* conversationSearchSteps(
  groups: readonly ConversationMessageDateGroup[],
  query: string,
): Generator<void, ConversationSearchModel, void> {
  const normalizedQuery = normalizeHistorySearchText(query);
  const model: ConversationSearchModel = {
    query,
    availableGroups: [],
    messageIdsByDate: new Map(),
    matchCounts: new Map(),
    matches: [],
    totalOccurrences: 0,
  };

  for (const group of groups) {
    if (!normalizedQuery) {
      model.availableGroups.push(group);
      continue;
    }
    const matchingIds = new Set<string>();
    for (const [messageIndex, message] of group.messages.entries()) {
      const text = normalizeHistorySearchText(conversationMessageText(message));
      let from = 0;
      let count = 0;
      while (from <= text.length - normalizedQuery.length) {
        const found = text.indexOf(normalizedQuery, from);
        if (found < 0) break;
        count += 1;
        from = found + normalizedQuery.length;
      }
      if (count) {
        matchingIds.add(message.id);
        model.matches.push({ dateKey: group.dateKey, messageId: message.id, messageIndex, count });
        model.totalOccurrences += count;
      }
      yield;
    }
    model.matchCounts.set(group.dateKey, matchingIds.size);
    model.messageIdsByDate.set(group.dateKey, matchingIds);
    if (matchingIds.size > 0 || conversationDateMatchesQuery(group, normalizedQuery)) model.availableGroups.push(group);
  }
  return model;
}

export function searchConversationGroups(
  groups: readonly ConversationMessageDateGroup[],
  query: string,
): ConversationSearchModel {
  const steps = conversationSearchSteps(groups, query);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

export async function searchConversationGroupsAsync(
  groups: readonly ConversationMessageDateGroup[],
  query: string,
  options: ConversationSearchOptions = {},
): Promise<ConversationSearchModel> {
  const steps = conversationSearchSteps(groups, query);
  const batchSize = Math.max(1, options.batchSize ?? 8);
  const yieldToEventLoop = options.yieldToEventLoop ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  let processed = 0;
  throwIfSearchAborted(options.signal);
  while (true) {
    throwIfSearchAborted(options.signal);
    const step = steps.next();
    if (step.done) return step.value;
    processed += 1;
    if (processed < batchSize) continue;
    processed = 0;
    await yieldToEventLoop();
    throwIfSearchAborted(options.signal);
  }
}

export interface ConversationSearchSegment {
  text: string;
  matched: boolean;
}

function normalizedTextWithOffsets(value: string): { text: string; offsets: Array<{ start: number; end: number }> } {
  let text = '';
  const offsets: Array<{ start: number; end: number }> = [];
  for (let index = 0; index < value.length;) {
    const point = String.fromCodePoint(value.codePointAt(index)!);
    const end = index + point.length;
    const normalized = point.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('pt-BR');
    text += normalized;
    for (let unit = 0; unit < normalized.length; unit += 1) offsets.push({ start: index, end });
    index = end;
  }
  return { text, offsets };
}

export function highlightConversationText(value: string, query: string): ConversationSearchSegment[] {
  const normalizedQuery = normalizeHistorySearchText(query);
  if (!normalizedQuery) return [{ text: value, matched: false }];
  const normalized = normalizedTextWithOffsets(value);
  const segments: ConversationSearchSegment[] = [];
  let sourceOffset = 0;
  let searchOffset = 0;
  while (searchOffset < normalized.text.length) {
    const matchIndex = normalized.text.indexOf(normalizedQuery, searchOffset);
    if (matchIndex < 0) break;
    const start = normalized.offsets[matchIndex]?.start;
    const end = normalized.offsets[matchIndex + normalizedQuery.length - 1]?.end;
    if (start === undefined || end === undefined || start < sourceOffset) {
      searchOffset = matchIndex + normalizedQuery.length;
      continue;
    }
    if (start > sourceOffset) segments.push({ text: value.slice(sourceOffset, start), matched: false });
    segments.push({ text: value.slice(start, end), matched: true });
    sourceOffset = end;
    searchOffset = matchIndex + normalizedQuery.length;
  }
  if (sourceOffset < value.length) segments.push({ text: value.slice(sourceOffset), matched: false });
  return segments.length ? segments : [{ text: value, matched: false }];
}

export function highlightConversationTextAt(value: string, query: string, occurrenceIndex: number): {
  segments: ConversationSearchSegment[];
  matchCount: number;
} {
  const normalizedQuery = normalizeHistorySearchText(query);
  if (!normalizedQuery) return { segments: [{ text: value, matched: false }], matchCount: 0 };
  const normalizedText = value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('pt-BR');
  let searchOffset = 0;
  let matchCount = 0;
  let activeNormalizedRange: { start: number; end: number } | undefined;
  while (searchOffset <= normalizedText.length - normalizedQuery.length) {
    const matchIndex = normalizedText.indexOf(normalizedQuery, searchOffset);
    if (matchIndex < 0) break;
    if (matchCount === occurrenceIndex) activeNormalizedRange = { start: matchIndex, end: matchIndex + normalizedQuery.length };
    matchCount += 1;
    searchOffset = matchIndex + normalizedQuery.length;
  }
  if (!activeNormalizedRange) return { segments: [{ text: value, matched: false }], matchCount };

  let normalizedOffset = 0;
  let sourceStart: number | undefined;
  let sourceEnd: number | undefined;
  for (let sourceOffset = 0; sourceOffset < value.length;) {
    const point = String.fromCodePoint(value.codePointAt(sourceOffset)!);
    const pointEnd = sourceOffset + point.length;
    const pointLength = point.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('pt-BR').length;
    const normalizedEnd = normalizedOffset + pointLength;
    if (sourceStart === undefined && normalizedEnd > activeNormalizedRange.start) sourceStart = sourceOffset;
    if (sourceStart !== undefined && normalizedEnd >= activeNormalizedRange.end) {
      sourceEnd = pointEnd;
      break;
    }
    normalizedOffset = normalizedEnd;
    sourceOffset = pointEnd;
  }
  if (sourceStart === undefined || sourceEnd === undefined) return { segments: [{ text: value, matched: false }], matchCount };
  const segments: ConversationSearchSegment[] = [];
  if (sourceStart > 0) segments.push({ text: value.slice(0, sourceStart), matched: false });
  segments.push({ text: value.slice(sourceStart, sourceEnd), matched: true });
  if (sourceEnd < value.length) segments.push({ text: value.slice(sourceEnd), matched: false });
  return { segments, matchCount };
}

export function conversationDateMatchesQuery(group: ConversationMessageDateGroup, query: string): boolean {
  const normalizedQuery = normalizeHistorySearchText(query);
  if (!normalizedQuery) return false;
  const [year, month, day] = group.dateKey.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  const numericLabel = date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  return [group.label, group.dateKey, numericLabel].some((candidate) => normalizeHistorySearchText(candidate).includes(normalizedQuery));
}

export function filterConversationDateGroupsBySearch(
  groups: readonly ConversationMessageDateGroup[],
  query: string,
): ConversationMessageDateGroup[] {
  if (!query.trim()) return [...groups];
  return groups.filter((group) => conversationDateMatchesQuery(group, query)
    || searchConversationMessages(group.messages, query).length > 0);
}

export function isArgumentationPlan(message: ConversationMessage): boolean {
  if (message.author !== 'AGENT' || message.messageType === 'AUDIO' || message.messageType === 'IMAGE') return false;
  const lines = (message.content ?? '').split(/\r?\n/).map((line) => line.trim());
  const situation = lines.findIndex((line) => /^\*{1,2}Situação\s*:/i.test(line));
  const headers = [1, 2, 3].map((number) => lines.findIndex((line) => new RegExp(`^\\*{1,2}ARGUMENTO\\s+${number}\\s*:`, 'i').test(line)));
  const numberedArguments = [1, 2, 3].map((number) => lines.findIndex((line) => new RegExp(`^\\*${number}\\.\\*`).test(line)));
  return situation >= 0
    && headers.every((index) => index > situation)
    && headers[0] < headers[1] && headers[1] < headers[2]
    && numberedArguments.every((index, argumentIndex) => index > headers[argumentIndex])
    && numberedArguments[0] < numberedArguments[1] && numberedArguments[1] < numberedArguments[2];
}

export async function copyConversationMessage(
  content: string,
  writeText: (value: string) => Promise<void>,
): Promise<boolean> {
  try {
    await writeText(content);
    return true;
  } catch {
    return false;
  }
}

export class ConversationMessagesContractError extends Error {
  constructor() {
    super('Resposta inválida do histórico de conversas.');
    this.name = 'ConversationMessagesContractError';
  }
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ConversationMessagesContractError();
  return value as Record<string, unknown>;
}

export function parseConversationMessagesPage(value: unknown): ConversationMessagePage {
  const source = record(value);
  if (!Array.isArray(source.items)
    || (source.nextCursor !== null && (typeof source.nextCursor !== 'string' || !source.nextCursor.trim()))) {
    throw new ConversationMessagesContractError();
  }
  let invalidCount = 0;
  const items: ConversationMessage[] = [];
  for (const value of source.items) {
    try {
      const item = record(value);
      const messageType = item.messageType === undefined ? 'TEXT' : item.messageType;
      const validMessageType = messageType === 'TEXT' || messageType === 'AUDIO' || messageType === 'IMAGE';
      const validContent = messageType === 'IMAGE' ? item.content === null : messageType === 'AUDIO'
        ? item.content === null || typeof item.content === 'string'
        : typeof item.content === 'string';
      const validImage = messageType !== 'IMAGE' || (
        (item.caption === null || typeof item.caption === 'string')
        && (item.mimeType === null || item.mimeType === 'image/jpeg' || item.mimeType === 'image/png' || item.mimeType === 'image/webp')
        && (item.mediaUrl === null || (typeof item.mediaUrl === 'string'
          && /^\/dashboard\/team\/members\/[0-9a-f-]{36}\/conversation-messages\/[0-9a-f-]{36}\/media$/i.test(item.mediaUrl)))
        && (item.mediaUrl === null) === (item.mimeType === null)
      );
      const validTranscription = item.transcription === undefined || item.transcription === null || typeof item.transcription === 'string';
      const validConversationId = item.conversationId === undefined || item.conversationId === null || typeof item.conversationId === 'string';
      if (typeof item.id !== 'string' || !item.id.trim()
        || (item.author !== 'COLLABORATOR' && item.author !== 'AGENT')
        || !validMessageType || !validContent || !validTranscription || !validConversationId || !validImage
        || typeof item.sentAt !== 'string' || !Number.isFinite(Date.parse(item.sentAt))) {
        invalidCount += 1;
        continue;
      }
      const parsed: ConversationMessage = {
        id: item.id,
        author: item.author,
        messageType,
        content: item.content as string | null,
        sentAt: item.sentAt,
      };
      if (item.transcription !== undefined) parsed.transcription = item.transcription as string | null;
      if (messageType === 'IMAGE') {
        parsed.caption = item.caption as string | null;
        parsed.mimeType = item.mimeType as ConversationMessage['mimeType'];
        parsed.mediaUrl = item.mediaUrl as string | null;
      }
      if (item.conversationId !== undefined) parsed.conversationId = item.conversationId as string | null;
      items.push(parsed);
    } catch {
      invalidCount += 1;
    }
  }
  if (invalidCount > 0) {
    console.warn(`Contrato do histórico de conversas: ${invalidCount} registro(s) inválido(s) ignorado(s).`);
  }
  return { items, nextCursor: source.nextCursor as string | null };
}

export function mergeConversationMessagePages(pages: readonly ConversationMessagePage[]): ConversationMessage[] {
  const byId = new Map<string, ConversationMessage>();
  for (const page of pages) {
    for (const message of page.items) {
      if (!byId.has(message.id)) byId.set(message.id, message);
    }
  }
  return [...byId.values()].sort((a, b) => {
    const timeOrder = Date.parse(a.sentAt) - Date.parse(b.sentAt);
    if (timeOrder !== 0) return timeOrder;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

export function findNewConversationDateKeys(
  previousMessages: readonly ConversationMessage[],
  refreshedMessages: readonly ConversationMessage[],
  activeDateKey: string,
): string[] {
  const previousIds = new Set(previousMessages.map((message) => message.id));
  return [...new Set(refreshedMessages
    .filter((message) => !previousIds.has(message.id))
    .map((message) => localDateKey(new Date(message.sentAt)))
    .filter((dateKey) => dateKey !== activeDateKey))].sort();
}

export function scrollTopAfterPrepending(previousTop: number, previousHeight: number, nextHeight: number): number {
  return previousTop + Math.max(0, nextHeight - previousHeight);
}

export interface ConversationVirtualRange {
  start: number;
  end: number;
  top: number;
  bottom: number;
}

export function conversationVirtualRange(
  offsets: readonly number[],
  scrollTop: number,
  viewportHeight: number,
  overscan = 8,
): ConversationVirtualRange {
  const count = Math.max(0, offsets.length - 1);
  if (count === 0) return { start: 0, end: 0, top: 0, bottom: 0 };
  const firstVisibleOffset = Math.max(0, scrollTop);
  const lastVisibleOffset = firstVisibleOffset + Math.max(0, viewportHeight);
  let low = 0;
  let high = count;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (offsets[middle + 1] < firstVisibleOffset) low = middle + 1;
    else high = middle;
  }
  const start = Math.max(0, low - Math.max(0, overscan));
  low = start;
  high = count;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (offsets[middle] <= lastVisibleOffset) low = middle + 1;
    else high = middle;
  }
  const end = Math.min(count, low + Math.max(0, overscan));
  return {
    start,
    end,
    top: offsets[start] ?? 0,
    bottom: Math.max(0, (offsets[count] ?? 0) - (offsets[end] ?? 0)),
  };
}

export function conversationVirtualRangeAroundIndex(
  offsets: readonly number[],
  index: number,
  overscan = 8,
): ConversationVirtualRange {
  const count = Math.max(0, offsets.length - 1);
  if (count === 0) return { start: 0, end: 0, top: 0, bottom: 0 };
  const target = Math.min(count - 1, Math.max(0, index));
  const padding = Math.max(0, overscan);
  const start = Math.max(0, target - padding);
  const end = Math.min(count, target + padding + 1);
  return {
    start,
    end,
    top: offsets[start] ?? 0,
    bottom: Math.max(0, (offsets[count] ?? 0) - (offsets[end] ?? 0)),
  };
}

export function conversationMessageScrollTop(
  currentScrollTop: number,
  viewportHeight: number,
  scrollHeight: number,
  viewportTop: number,
  messageTop: number,
  messageHeight: number,
): number {
  const centeredOffset = Math.max(0, (viewportHeight - messageHeight) / 2);
  const requestedTop = currentScrollTop + messageTop - viewportTop - centeredOffset;
  return Math.min(Math.max(0, requestedTop), Math.max(0, scrollHeight - viewportHeight));
}

export function isConversationTimelineAwayFromLatest(scrollHeight: number, clientHeight: number, scrollTop: number, threshold = 160): boolean {
  return scrollHeight - clientHeight - scrollTop > threshold;
}

function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function dayStart(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function dateLabel(date: Date, now: Date): string {
  const difference = Math.round((dayStart(now).getTime() - dayStart(date).getTime()) / 86_400_000);
  const dayMonth = date.toLocaleDateString('pt-BR', { day: '2-digit', month: 'long' });
  if (difference === 0) return `Hoje, ${dayMonth}`;
  if (difference === 1) return `Ontem, ${dayMonth}`;
  return date.toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' });
}

export function groupConversationMessagesByDate(
  messages: readonly ConversationMessage[],
  now = new Date(),
): ConversationMessageDateGroup[] {
  const groups: ConversationMessageDateGroup[] = [];
  const byDate = new Map<string, ConversationMessageDateGroup>();
  for (const message of messages) {
    const sentAt = new Date(message.sentAt);
    const dateKey = localDateKey(sentAt);
    let group = byDate.get(dateKey);
    if (!group) {
      group = { dateKey, label: dateLabel(sentAt, now), messages: [] };
      byDate.set(dateKey, group);
      groups.push(group);
    }
    group.messages.push(message);
  }
  return groups;
}

export function orderConversationDateGroupsForNavigation(
  groups: readonly ConversationMessageDateGroup[],
  today = new Date(),
): ConversationMessageDateGroup[] {
  const todayKey = localDateKey(today);
  const todayGroup = groups.find((group) => group.dateKey === todayKey);
  const previousGroups = groups
    .filter((group) => group.dateKey !== todayKey)
    .sort((left, right) => right.dateKey.localeCompare(left.dateKey));
  return todayGroup ? [todayGroup, ...previousGroups] : previousGroups;
}
