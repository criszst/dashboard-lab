import React, { startTransition, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Check, ChevronDown, ChevronUp, Clock3, Copy, Image as ImageIcon, LoaderCircle, MessageCircle, Mic, RefreshCw, Search, Sparkles, UserRound, X } from 'lucide-react';

import { listConversationMessages } from '../auth/api';
import { loadConversationImage } from '../dashboard/conversation-image';
import { disposeConversationSearchWorker, searchConversationGroupsOffThread } from '../dashboard/conversation-search';
import { formatFullName, getInitials } from '../dashboard/user-name';
import { dashboardDataCache } from '../dashboard/cache';
import { dashboardKeys } from '../dashboard/keys';
import {
  copyConversationMessage,
  conversationMessageScrollTop,
  conversationVirtualRange,
  conversationVirtualRangeAroundIndex,
  conversationMessageText,
  getConversationHistoryViewState,
  groupConversationMessagesByDate,
  highlightConversationText,
  highlightConversationTextAt,
  isConversationTimelineAwayFromLatest,
  isArgumentationPlan,
  findNewConversationDateKeys,
  loadAllConversationMessagePages,
  mergeConversationMessagePages,
  orderConversationDateGroupsForNavigation,
  parseConversationText,
  searchConversationGroups,
  setConversationHistoryViewState,
  scrollTopAfterPrepending,
  refreshConversationMessagePages,
  reconcileRefreshedConversationPages,
  type ConversationMessage,
  type ConversationMessageDateGroup,
  type ConversationMessagePage,
  type ConversationSearchModel,
} from '../dashboard/conversation-messages';
import { teamPhoneDisplay, type TeamMember } from '../dashboard/team';
import { DashboardModal } from './DashboardModal';
import { showDashboardToast } from '../dashboard/toasts';
import { LoadingSkeleton } from './LoadingSkeleton';

type ConversationHistoryPanelProps = {
  accessToken?: string;
  organizationId?: string;
  member: TeamMember;
  groups: ConversationMessageDateGroup[];
  loading: boolean;
  error: string | null;
  hasOlder: boolean;
  loadingOlder: boolean;
  paginationError: string | null;
  onRetry(): void;
  onLoadOlder(): void;
  onJumpToDate(dateKey: string): void;
  searchValue: string;
  onSearchChange(value: string): void;
  hasIncompleteHistory: boolean;
  onClose(): void;
  onRefresh(): void;
  refreshing: boolean;
  activeDateKey?: string;
  newMessageDateKeys?: string[];
  timelineRef?: RefObject<HTMLDivElement | null>;
};

function messageTime(value: string) {
  return new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' }).format(new Date(value));
}

function FormattedMessage({ content, searchValue, activeOccurrence }: { content: string; searchValue: string; activeOccurrence: number | null }) {
  let occurrence = 0;
  const compactHighlight = searchValue.trim().length <= 1;
  if (compactHighlight && activeOccurrence === null) {
    return <>{parseConversationText(content).map((segment, index) => <span key={index} className={segment.bold ? 'font-bold' : segment.italic ? 'italic' : undefined}>{segment.text}</span>)}</>;
  }
  return <>
    {parseConversationText(content).map((segment, index) => {
      const activeParts = compactHighlight
        ? highlightConversationTextAt(segment.text, searchValue, (activeOccurrence ?? -1) - occurrence)
        : null;
      const parts = activeParts?.segments ?? highlightConversationText(segment.text, searchValue);
      let segmentOccurrence = 0;
      const renderedParts = parts.map((part, partIndex) => {
        if (!part.matched) return <span key={partIndex}>{part.text}</span>;
        const isActive = compactHighlight || occurrence + segmentOccurrence === activeOccurrence;
        segmentOccurrence += 1;
        return <mark key={partIndex} data-search-occurrence={isActive ? 'active' : undefined} className={`rounded px-0.5 text-inherit ${isActive ? 'bg-emerald-300 ring-2 ring-emerald-600/40' : 'bg-amber-200'}`}>{part.text}</mark>;
      });
      occurrence += activeParts?.matchCount ?? segmentOccurrence;
      return <span key={index} className={segment.bold ? 'font-bold' : segment.italic ? 'italic' : undefined}>
        {renderedParts}
      </span>;
    })}
  </>;
}

function latestMessageDateTime(group: ConversationMessageDateGroup): string {
  const latest = group.messages.at(-1)?.sentAt;
  if (!latest) return group.label;
  const date = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(latest));
  return `${date} às ${messageTime(latest)}`;
}

function ConversationImage({ message, accessToken, organizationId, searchValue, activeOccurrence }: {
  message: ConversationMessage; accessToken?: string; organizationId?: string; searchValue: string; activeOccurrence: number | null;
}) {
  const imageContainerRef = useRef<HTMLDivElement>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [inView, setInView] = useState(false);
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'error'>(message.mediaUrl ? 'idle' : 'error');
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    const container = imageContainerRef.current;
    if (!container) return;
    if (typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      setInView(true);
      observer.disconnect();
    }, { rootMargin: '320px 0px' });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!message.mediaUrl || !accessToken || !organizationId) {
      setState('error');
      return;
    }
    if (!inView) return;
    const controller = new AbortController();
    let objectUrl: string | null = null;
    setState('loading');
    void loadConversationImage(message.mediaUrl, accessToken, organizationId, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setImageUrl(objectUrl);
        setState('ready');
      })
      .catch(() => { if (!controller.signal.aborted) setState('error'); });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [accessToken, inView, message.mediaUrl, organizationId]);
  useEffect(() => {
    if (!expanded) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setExpanded(false); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [expanded]);
  return <div ref={imageContainerRef}>
    {state === 'idle' && <div aria-hidden="true" className="h-40 w-56 max-w-full rounded-xl bg-slate-100" />}
    {state === 'loading' && <div role="status" className="flex h-40 w-56 max-w-full items-center justify-center gap-2 rounded-xl bg-slate-100 text-xs text-slate-500"><LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />Carregando imagem…</div>}
    {state === 'error' && <div role="status" className="flex h-40 w-56 max-w-full items-center justify-center gap-2 rounded-xl bg-slate-100 text-xs text-slate-500"><ImageIcon className="h-4 w-4" aria-hidden="true" />Imagem indisponível</div>}
    {state === 'ready' && imageUrl && <button type="button" onClick={() => setExpanded(true)} aria-label="Ampliar imagem" className="block max-w-full overflow-hidden rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500">
      <img src={imageUrl} alt={message.caption || 'Imagem da conversa'} className="max-h-64 max-w-full object-contain" onError={() => setState('error')} />
    </button>}
    {message.caption && <p className="mt-2 break-words text-sm leading-6 [overflow-wrap:anywhere]"><FormattedMessage content={message.caption} searchValue={searchValue} activeOccurrence={activeOccurrence} /></p>}
    {expanded && imageUrl && <div role="dialog" aria-modal="true" aria-label="Imagem ampliada" className="fixed inset-0 z-[var(--layer-modal)] flex items-center justify-center bg-slate-950/90 p-4" onClick={() => setExpanded(false)}>
      <button type="button" aria-label="Fechar imagem" onClick={() => setExpanded(false)} className="absolute right-4 top-4 rounded-full bg-white p-2 text-slate-900"><X className="h-5 w-5" /></button>
      <img src={imageUrl} alt={message.caption || 'Imagem da conversa'} className="max-h-[90vh] max-w-[95vw] object-contain" onClick={(event) => event.stopPropagation()} />
    </div>}
  </div>;
}

const MessageBubble = React.memo(function MessageBubble({ message, name, searchValue, searchMatch, activeOccurrence, position, total, accessToken, organizationId }: { message: ConversationMessage; name: string; searchValue: string; searchMatch: boolean; activeOccurrence: number | null; position: number; total: number; accessToken?: string; organizationId?: string }) {
  const collaborator = message.author === 'COLLABORATOR';
  const audio = message.messageType === 'AUDIO';
  const image = message.messageType === 'IMAGE';
  const visibleText = conversationMessageText(message);
  const copyablePlan = isArgumentationPlan(message);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  async function copyMessage() {
    const succeeded = typeof navigator !== 'undefined' && Boolean(navigator.clipboard)
      ? await copyConversationMessage(visibleText, (content) => navigator.clipboard.writeText(content))
      : false;
    setCopyState(succeeded ? 'copied' : 'failed');
  }
  return (
    <article role="listitem" aria-posinset={position} aria-setsize={total} data-message-id={message.id} data-search-match={searchMatch ? searchValue : undefined} className={`flex w-full ${collaborator ? 'justify-start' : 'justify-end'}`}>
      <div className={`w-fit max-w-[92%] rounded-2xl border px-4 py-3 shadow-sm md:max-w-[min(70%,680px)] ${collaborator
        ? 'rounded-tl-md border-slate-200 bg-white text-slate-800'
        : 'rounded-tr-md border-emerald-200 bg-emerald-50/80 text-slate-800'}`}>
        <div className={`mb-2 flex items-center gap-2 text-[11px] font-bold ${collaborator ? 'text-slate-500' : 'text-emerald-800'}`}>
          {collaborator
            ? <UserRound className="h-3.5 w-3.5" aria-hidden="true" />
            : <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />}
          <span>{collaborator ? name : 'Agent Ceruti'}</span>
        </div>
        {audio && <div aria-label="Áudio transcrito" className="mb-1.5 inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2 py-1 text-[10px] font-semibold text-slate-600"><Mic className="h-3 w-3" aria-hidden="true" />Áudio transcrito</div>}
        {image ? <ConversationImage message={message} accessToken={accessToken} organizationId={organizationId} searchValue={searchValue} activeOccurrence={activeOccurrence} />
          : <p className="break-words text-sm leading-6 [overflow-wrap:anywhere] [white-space:pre-wrap]">{audio && message.transcription == null ? 'Transcrição indisponível' : <FormattedMessage content={visibleText} searchValue={searchValue} activeOccurrence={activeOccurrence} />}</p>}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          {copyablePlan && <button type="button" onClick={() => void copyMessage()} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-[11px] font-semibold text-slate-500 transition hover:bg-white/70 hover:text-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 sm:min-h-7" aria-label="Copiar plano de argumentação">
            {copyState === 'copied' ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
            {copyState === 'copied' ? 'Plano copiado' : 'Copiar plano'}
          </button>}
          {copyablePlan && <span className="sr-only" aria-live="polite">{copyState === 'copied' ? 'Plano copiado' : copyState === 'failed' ? 'Não foi possível copiar o plano' : ''}</span>}
          <time dateTime={message.sentAt} className="ml-auto text-[10px] font-medium tabular-nums text-slate-400">{messageTime(message.sentAt)}</time>
        </div>
        {copyablePlan && copyState === 'failed' && <p role="status" className="mt-1 text-right text-[11px] font-medium text-rose-700">Não foi possível copiar o plano.</p>}
      </div>
    </article>
  );
});

export function ConversationHistoryPanel({
  accessToken,
  organizationId,
  member,
  groups,
  loading,
  error,
  hasOlder,
  loadingOlder,
  paginationError,
  onRetry,
  onLoadOlder,
  onJumpToDate,
  searchValue,
  onSearchChange,
  hasIncompleteHistory,
  onClose,
  onRefresh,
  refreshing,
  activeDateKey,
  newMessageDateKeys = [],
  timelineRef,
}: ConversationHistoryPanelProps & { key?: string | number }) {
  const reduceMotion = useReducedMotion();
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const [timelineViewport, setTimelineViewport] = useState({ top: 0, height: 0, listTop: 0 });
  const [rowMeasurementVersion, setRowMeasurementVersion] = useState(0);
  const messageListRef = useRef<HTMLDivElement>(null);
  const rowHeightsRef = useRef(new Map<string, number>());
  const firstVisibleIndexRef = useRef(0);
  const scrollFrameRef = useRef<number | null>(null);
  const lastSearchScrollRef = useRef('');
  const pendingSearchTargetRef = useRef<{ dateKey: string; messageId: string } | null>(null);
  const [searchJumpRevision, setSearchJumpRevision] = useState(0);
  const [searchTargetIndex, setSearchTargetIndex] = useState<number | null>(null);
  const [searchCursor, setSearchCursor] = useState<{ query: string; index: number }>({ query: '', index: 0 });
  const messageCount = groups.reduce((total, group) => total + group.messages.length, 0);
  const searchableTextLength = useMemo(() => groups.reduce(
    (total, group) => total + group.messages.reduce((groupTotal, message) => groupTotal + conversationMessageText(message).length, 0),
    0,
  ), [groups]);
  const deferredSearchValue = useDeferredValue(searchValue);
  // Small histories stay synchronous for immediate feedback; larger loaded histories are searched in cancellable event-loop batches.
  const useAsyncSearch = deferredSearchValue.trim().length > 0 && (messageCount > 16 || searchableTextLength > 16_000);
  const immediateSearchModel = useMemo(
    () => useAsyncSearch ? null : searchConversationGroups(groups, deferredSearchValue),
    [deferredSearchValue, groups, useAsyncSearch],
  );
  const [asyncSearchState, setAsyncSearchState] = useState<{ groups: ConversationMessageDateGroup[]; model: ConversationSearchModel } | null>(null);
  useEffect(() => {
    if (!useAsyncSearch) return;
    const controller = new AbortController();
    void searchConversationGroupsOffThread(groups, deferredSearchValue, controller.signal)
      .then((model) => setAsyncSearchState({ groups, model }))
      .catch((error: unknown) => {
        if (!(error instanceof Error) || error.name !== 'AbortError') console.error('Falha ao pesquisar histórico de conversas.', error);
      });
    return () => controller.abort();
  }, [deferredSearchValue, groups, useAsyncSearch]);
  useEffect(() => () => disposeConversationSearchWorker(groups), [groups]);
  const currentAsyncModel = useAsyncSearch && asyncSearchState?.groups === groups && asyncSearchState.model.query === deferredSearchValue
    ? asyncSearchState.model
    : null;
  const isSearchPending = searchValue.trim().length > 0
    && (deferredSearchValue !== searchValue || (useAsyncSearch && currentAsyncModel === null));
  const emptySearchModel = useMemo(() => searchConversationGroups(groups, ''), [groups]);
  const searchModel = deferredSearchValue === searchValue
    ? immediateSearchModel ?? currentAsyncModel ?? emptySearchModel
    : emptySearchModel;
  const activeSearchIndex = !isSearchPending && searchCursor.query === deferredSearchValue ? Math.min(searchCursor.index, Math.max(0, searchModel.totalOccurrences - 1)) : 0;
  const findOccurrence = (index: number) => {
    let offset = index;
    for (const match of searchModel.matches) {
      if (offset < match.count) return { ...match, occurrenceInMessage: offset };
      offset -= match.count;
    }
    return undefined;
  };
  const activeOccurrence = isSearchPending ? undefined : findOccurrence(activeSearchIndex);
  const availableGroups = searchModel.availableGroups;
  const selectedGroup = availableGroups.find((group) => group.dateKey === activeDateKey) ?? availableGroups.at(-1);
  const lastSelectedDateRef = useRef(selectedGroup?.dateKey ?? '');
  const navigationGroups = orderConversationDateGroupsForNavigation(availableGroups);
  const selectedMessages = selectedGroup?.messages ?? [];
  const selectedMatchIds = selectedGroup ? searchModel.messageIdsByDate.get(selectedGroup.dateKey) : undefined;
  const rowOffsets = useMemo(() => {
    const offsets = [0];
    for (const message of selectedMessages) offsets.push(offsets.at(-1)! + (rowHeightsRef.current.get(message.id) ?? 152));
    return offsets;
  }, [rowMeasurementVersion, selectedMessages]);
  const viewportRange = conversationVirtualRange(rowOffsets, Math.max(0, timelineViewport.top - timelineViewport.listTop), timelineViewport.height, 8);
  const forceSearchTarget = searchTargetIndex !== null && pendingSearchTargetRef.current?.dateKey === selectedGroup?.dateKey;
  const virtualRange = forceSearchTarget
    ? conversationVirtualRangeAroundIndex(rowOffsets, searchTargetIndex, 8)
    : viewportRange;
  const visibleMessages = selectedMessages.slice(virtualRange.start, virtualRange.end);
  firstVisibleIndexRef.current = conversationVirtualRange(rowOffsets, Math.max(0, timelineViewport.top - timelineViewport.listTop), timelineViewport.height, 0).start;
  const updateJumpToLatestVisibility = () => {
    const timeline = timelineRef?.current;
    if (timeline) setShowJumpToLatest(isConversationTimelineAwayFromLatest(timeline.scrollHeight, timeline.clientHeight, timeline.scrollTop));
  };
  const onTimelineScroll = () => {
    updateJumpToLatestVisibility();
    if (scrollFrameRef.current !== null) return;
    scrollFrameRef.current = requestAnimationFrame(() => {
      scrollFrameRef.current = null;
      const timeline = timelineRef?.current;
      if (!timeline) return;
      setTimelineViewport((current) => current.top === timeline.scrollTop ? current : { ...current, top: timeline.scrollTop });
    });
  };
  useEffect(() => () => {
    if (scrollFrameRef.current !== null) cancelAnimationFrame(scrollFrameRef.current);
  }, []);
  const jumpToLatest = () => {
    const timeline = timelineRef?.current;
    if (!timeline) return;
    timeline.scrollTo({ top: timeline.scrollHeight, behavior: reduceMotion ? 'auto' : 'smooth' });
    updateJumpToLatestVisibility();
  };
  const measureTimeline = () => {
    const timeline = timelineRef?.current;
    if (!timeline) return;
    const listTop = messageListRef.current
      ? messageListRef.current.getBoundingClientRect().top - timeline.getBoundingClientRect().top + timeline.scrollTop
      : 0;
    setTimelineViewport((current) => {
      const next = { top: timeline.scrollTop, height: timeline.clientHeight, listTop };
      return current.top === next.top && current.height === next.height && current.listTop === next.listTop ? current : next;
    });
  };
  useLayoutEffect(() => {
    const timeline = timelineRef?.current;
    if (!timeline) return;
    measureTimeline();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measureTimeline);
    observer.observe(timeline);
    if (messageListRef.current) observer.observe(messageListRef.current);
    return () => observer.disconnect();
  }, [activeDateKey, error, hasIncompleteHistory, hasOlder, selectedGroup?.dateKey, timelineRef]);
  useLayoutEffect(() => {
    const list = messageListRef.current;
    const timeline = timelineRef?.current;
    if (!list || !timeline || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      let changed = false;
      let scrollCorrection = 0;
      let totalHeightCorrection = 0;
      const wasAtBottom = timeline.scrollHeight - timeline.clientHeight - timeline.scrollTop <= 80;
      for (const entry of entries) {
        const row = entry.target as HTMLElement;
        const messageId = row.dataset.messageId;
        const index = Number(row.dataset.messageIndex);
        if (!messageId || !Number.isInteger(index)) continue;
        const height = entry.borderBoxSize?.[0]?.blockSize ?? row.getBoundingClientRect().height;
        const previousHeight = rowHeightsRef.current.get(messageId) ?? 152;
        if (Math.abs(previousHeight - height) < 1) continue;
        rowHeightsRef.current.set(messageId, height);
        totalHeightCorrection += height - previousHeight;
        if (index < firstVisibleIndexRef.current) scrollCorrection += height - previousHeight;
        changed = true;
      }
      if (!changed) return;
      if (wasAtBottom) scrollCorrection = totalHeightCorrection;
      if (scrollCorrection !== 0) {
        timeline.scrollTop += scrollCorrection;
        setTimelineViewport((current) => ({ ...current, top: timeline.scrollTop }));
      }
      setRowMeasurementVersion((version) => version + 1);
    });
    list.querySelectorAll<HTMLElement>('[data-message-index]').forEach((row) => observer.observe(row));
    return () => observer.disconnect();
  }, [selectedGroup?.dateKey, selectedMessages, timelineRef, virtualRange.end, virtualRange.start]);
  useLayoutEffect(() => {
    if (isSearchPending || deferredSearchValue !== searchValue || !activeOccurrence || activeOccurrence.dateKey === selectedGroup?.dateKey) return;
    onJumpToDate(activeOccurrence.dateKey);
  }, [activeOccurrence, deferredSearchValue, isSearchPending, onJumpToDate, searchValue, selectedGroup?.dateKey]);
  useLayoutEffect(() => {
    if (lastSelectedDateRef.current === (selectedGroup?.dateKey ?? '')) return;
    lastSelectedDateRef.current = selectedGroup?.dateKey ?? '';
    lastSearchScrollRef.current = '';
    pendingSearchTargetRef.current = null;
    setSearchTargetIndex(null);
  }, [selectedGroup?.dateKey]);
  useLayoutEffect(() => {
    if (isSearchPending || deferredSearchValue !== searchValue) {
      pendingSearchTargetRef.current = null;
      setSearchTargetIndex(null);
      return;
    }
    if (!deferredSearchValue.trim()) {
      pendingSearchTargetRef.current = null;
      lastSearchScrollRef.current = '';
      setSearchTargetIndex(null);
      return;
    }
    if (!selectedGroup || !selectedMatchIds?.size) {
      pendingSearchTargetRef.current = null;
      lastSearchScrollRef.current = '';
      setSearchTargetIndex(null);
      return;
    }
    const targetOccurrence = activeOccurrence?.dateKey === selectedGroup.dateKey ? activeOccurrence : (() => {
      const match = searchModel.matches.find((item) => item.dateKey === selectedGroup.dateKey);
      return match ? { ...match, occurrenceInMessage: 0 } : undefined;
    })();
    const searchKey = `${selectedGroup.dateKey}:${deferredSearchValue}:${targetOccurrence?.messageId ?? ''}:${targetOccurrence?.occurrenceInMessage ?? 0}`;
    if (lastSearchScrollRef.current === searchKey) return;
    const targetIndex = targetOccurrence ? targetOccurrence.messageIndex : selectedMessages.findIndex((message) => selectedMatchIds.has(message.id));
    const timeline = timelineRef?.current;
    if (targetIndex < 0 || !timeline) return;
    lastSearchScrollRef.current = searchKey;
    const targetTop = timelineViewport.listTop + rowOffsets[targetIndex] - (timeline.clientHeight - 152) / 2;
    const estimatedTop = Math.min(Math.max(0, targetTop), Math.max(0, timeline.scrollHeight - timeline.clientHeight));
    pendingSearchTargetRef.current = { dateKey: selectedGroup.dateKey, messageId: selectedMessages[targetIndex].id };
    setSearchTargetIndex(targetIndex);
    timeline.scrollTop = estimatedTop;
    setTimelineViewport((current) => ({ ...current, top: estimatedTop }));
    setSearchJumpRevision((revision) => revision + 1);
  }, [activeOccurrence, deferredSearchValue, isSearchPending, rowOffsets, searchModel.matches, searchValue, selectedGroup, selectedMatchIds, selectedMessages, timelineRef, timelineViewport.listTop]);
  useLayoutEffect(() => {
    const pending = pendingSearchTargetRef.current;
    const timeline = timelineRef?.current;
    if (!pending || !timeline || pending.dateKey !== selectedGroup?.dateKey) return;
    const target = [...timeline.querySelectorAll<HTMLElement>('[data-message-id]')]
      .find((message) => message.dataset.messageId === pending.messageId);
    if (!target) return;
    const timelineRect = timeline.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const exactTop = conversationMessageScrollTop(
      timeline.scrollTop,
      timeline.clientHeight,
      timeline.scrollHeight,
      timelineRect.top,
      targetRect.top,
      targetRect.height,
    );
    const targetMeasured = rowHeightsRef.current.has(pending.messageId) || typeof ResizeObserver === 'undefined';
    if (targetMeasured) {
      pendingSearchTargetRef.current = null;
      setSearchTargetIndex(null);
    }
    if (Math.abs(exactTop - timeline.scrollTop) < 1) return;
    timeline.scrollTop = exactTop;
    setTimelineViewport((current) => ({ ...current, top: exactTop }));
  }, [searchJumpRevision, rowMeasurementVersion, searchTargetIndex, selectedGroup?.dateKey, timelineRef, timelineViewport.top, virtualRange.end, virtualRange.start]);
  const moveSearch = (direction: -1 | 1) => {
    if (!searchModel.totalOccurrences) return;
    const nextIndex = (activeSearchIndex + direction + searchModel.totalOccurrences) % searchModel.totalOccurrences;
    const next = findOccurrence(nextIndex);
    if (!next) return;
    setSearchCursor({ query: deferredSearchValue, index: nextIndex });
    if (next.dateKey !== selectedGroup?.dateKey) onJumpToDate(next.dateKey);
  };
  const search = <div className="min-w-0">
    <div className="flex min-w-0 items-center rounded-xl border border-emerald-200 bg-white shadow-sm transition focus-within:border-emerald-500 focus-within:ring-2 focus-within:ring-emerald-100">
      <label className="relative min-w-0 flex-1">
        <span className="sr-only">Buscar mensagem ou data nas mensagens carregadas</span>
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-emerald-700" aria-hidden="true" />
        <input value={searchValue} onChange={(event) => onSearchChange(event.target.value)} type="text" placeholder="Buscar mensagem..." className="w-full min-w-0 rounded-l-xl bg-transparent py-2.5 pl-9 pr-2 text-xs text-slate-700 outline-none placeholder:text-slate-400" />
      </label>
      {searchValue && <button type="button" onClick={() => onSearchChange('')} aria-label="Limpar busca" className="mr-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-emerald-50 hover:text-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"><X className="h-3.5 w-3.5" aria-hidden="true" /></button>}
    </div>
    <p className="mt-1.5 px-1 text-[10px] leading-4 text-slate-400">Busca em mensagens e datas já carregadas.</p>
  </div>;
  const dateFilter = <label className="block min-w-0">
    <span className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-slate-400">Filtro de data</span>
    <span className="relative block">
      <select aria-label="Filtro de data" value={selectedGroup?.dateKey ?? ''} onChange={(event) => onJumpToDate(event.target.value)} disabled={availableGroups.length === 0} className="w-full appearance-none rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-3 pr-9 text-xs font-semibold text-slate-700 outline-none transition hover:border-emerald-300 focus:border-emerald-500 focus:bg-white focus:ring-2 focus:ring-emerald-100 disabled:opacity-60">
        {navigationGroups.length === 0 ? <option value="">Datas carregadas</option> : navigationGroups.map((group) => <option key={group.dateKey} value={group.dateKey}>{group.label}{newMessageDateKeys.includes(group.dateKey) ? ' · novas mensagens' : ''}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
    </span>
  </label>;
  return (
    <div className="flex h-full min-h-0 flex-col bg-slate-50">
      <header className="relative z-20 flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-6 sm:py-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 ring-1 ring-emerald-100" aria-hidden="true"><MessageCircle className="h-5 w-5" /></span>
          <div className="min-w-0">
            <h2 id="conversation-history-title" className="truncate text-base font-bold tracking-tight text-slate-900 sm:text-lg">Histórico de conversas de {formatFullName(member.name)}</h2>
            <p className="mt-0.5 text-xs font-medium text-slate-500">Mensagens registradas pelo Agent Campo</p>
          </div>
        </div>
        <div className="order-3 flex w-full justify-center md:absolute md:left-1/2 md:top-1/2 md:order-none md:w-auto md:-translate-x-1/2 md:-translate-y-1/2">
          <button type="button" aria-label="Atualizar histórico" onClick={onRefresh} disabled={refreshing || loading} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-emerald-700 px-8 py-2 text-xs font-bold text-white shadow-sm ring-1 ring-emerald-800/10 transition hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 disabled:cursor-wait disabled:opacity-60">
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
            {refreshing ? 'Atualizando...' : 'Atualizar histórico'}
          </button>
          <span className="sr-only" aria-live="polite">{refreshing ? 'Atualizando histórico' : ''}</span>
        </div>
        <button type="button" aria-label="Fechar histórico de conversas" onClick={onClose} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500">
            <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[270px_minmax(0,1fr)] lg:grid-cols-[310px_minmax(0,1fr)]">
        <aside className="flex min-h-0 flex-col border-b border-slate-200 bg-white md:border-b-0 md:border-r" aria-label="Navegação do histórico">
          <MemberSummary member={member} />
          <div className="hidden shrink-0 space-y-3 px-4 py-4 md:block">
            {dateFilter}
            {search}
          </div>
          <div className="hidden min-h-0 flex-1 px-3 pb-4 md:block">
            {loading && groups.length === 0 ? <DateSkeleton /> : groups.length === 0 ? <p className="px-2 py-3 text-xs leading-5 text-slate-500">As datas aparecerão conforme as mensagens forem carregadas.</p> : availableGroups.length === 0 ? <p className="px-2 py-4 text-xs leading-5 text-slate-500">Nenhum dia corresponde à busca.</p> : (
              <nav className="max-h-full overflow-y-auto px-1 pb-1 pr-1" aria-label="Ir para uma data">
                {navigationGroups.map((group, index) => {
                  const active = selectedGroup?.dateKey === group.dateKey;
                  const hasNewMessages = newMessageDateKeys.includes(group.dateKey);
                  const matchedMessages = searchModel.matchCounts.get(group.dateKey) ?? 0;
                  return <React.Fragment key={group.dateKey}>
                    {index === 1 && navigationGroups[0]?.label.startsWith('Hoje,') && <div role="separator" aria-label="Dias anteriores" className="flex items-center gap-2 py-3 text-[10px] font-bold uppercase tracking-wider text-slate-400"><span className="h-px flex-1 bg-slate-200" />Dias anteriores<span className="h-px flex-1 bg-slate-200" /></div>}
                    <button type="button" aria-current={active ? 'location' : undefined} onClick={() => onJumpToDate(group.dateKey)} className={`mb-2.5 flex min-h-[68px] w-full items-center gap-3 rounded-2xl border px-3 py-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${hasNewMessages ? 'border-emerald-300 bg-emerald-50/50' : active ? 'border-emerald-600 bg-white text-emerald-800 shadow-sm ring-1 ring-emerald-100' : 'border-slate-200 bg-white text-slate-700 hover:border-emerald-300 hover:shadow-sm'}`}>
                      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${active ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-500'}`}><Clock3 className="h-5 w-5" aria-hidden="true" /></span>
                      <span className="min-w-0 flex-1">
                        <span className={`block truncate text-xs font-bold ${active ? 'text-emerald-700' : 'text-slate-800'}`}>{latestMessageDateTime(group)}</span>
                        <span className="mt-0.5 block truncate text-[10px] font-medium text-slate-400">{group.label}</span>
                        {hasNewMessages && <span className="mt-1 inline-block rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">Novas mensagens</span>}
                        <span className="sr-only">{matchedMessages > 0 && searchValue ? `${matchedMessages} mensagens correspondem à busca` : `${group.messages.length} mensagens carregadas`}</span>
                      </span>
                      <ChevronDown className={`h-4 w-4 shrink-0 -rotate-90 ${active ? 'text-emerald-600' : 'text-slate-300'}`} aria-hidden="true" />
                    </button>
                  </React.Fragment>;
                })}
              </nav>
            )}
          </div>
          <p className="hidden shrink-0 border-t border-slate-100 px-5 py-3 text-[11px] font-medium text-slate-400 md:block">{messageCount.toLocaleString('pt-BR')} mensagens carregadas</p>
        </aside>

        <main className="relative flex min-h-0 min-w-0 flex-col bg-slate-50">
          {searchValue.trim() && <div role="group" aria-label="Navegação dos resultados da busca" className="absolute right-5 top-4 z-10 flex items-center gap-1 rounded-xl border border-emerald-200 bg-white/95 px-2 py-1.5 shadow-md backdrop-blur-sm">
            <span aria-live="polite" aria-atomic="true" className="min-w-[3.5rem] px-1 text-center text-xs font-semibold tabular-nums text-slate-600">{isSearchPending ? 'Buscando…' : searchModel.totalOccurrences ? `${activeSearchIndex + 1}/${searchModel.totalOccurrences}` : '0/0'}</span>
            <button type="button" onClick={() => moveSearch(-1)} disabled={isSearchPending || !searchModel.totalOccurrences} aria-label="Resultado anterior" title="Resultado anterior" className="flex h-8 w-8 items-center justify-center rounded-lg text-emerald-800 transition hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:cursor-not-allowed disabled:text-slate-300"><ChevronUp className="h-4 w-4" aria-hidden="true" /></button>
            <button type="button" onClick={() => moveSearch(1)} disabled={isSearchPending || !searchModel.totalOccurrences} aria-label="Próximo resultado" title="Próximo resultado" className="flex h-8 w-8 items-center justify-center rounded-lg text-emerald-800 transition hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:cursor-not-allowed disabled:text-slate-300"><ChevronDown className="h-4 w-4" aria-hidden="true" /></button>
          </div>}
          <div className="flex shrink-0 flex-col gap-3 border-b border-slate-200/80 bg-white px-4 py-3 md:hidden">
            {dateFilter}
            {search}
          </div>

          <div ref={timelineRef} data-selected-date={selectedGroup?.dateKey} onScroll={onTimelineScroll} className="conversation-history-timeline min-h-0 flex-1 overflow-y-auto overscroll-contain [overflow-anchor:none] px-4 py-4 sm:px-6 sm:py-6" aria-label="Mensagens em ordem cronológica" aria-busy={loading && messageCount === 0}>
            {hasOlder && (
              <div className="mb-5 flex min-h-10 flex-col items-center justify-center gap-2">
                <button type="button" onClick={onLoadOlder} disabled={loadingOlder} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 shadow-sm transition hover:border-emerald-200 hover:bg-emerald-50/70 hover:text-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:cursor-wait disabled:opacity-60">
                  {loadingOlder ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Clock3 className="h-4 w-4" aria-hidden="true" />}
            {loadingOlder ? 'Carregando histórico completo…' : 'Carregar histórico completo'}
                </button>
                {paginationError && <p role="alert" className="text-xs text-rose-700">Não foi possível carregar mensagens anteriores. <button type="button" onClick={onLoadOlder} className="font-bold underline">Tentar novamente</button></p>}
              </div>
            )}

            {error && messageCount > 0 && <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">Não foi possível atualizar o histórico. <button type="button" onClick={onRetry} className="inline-flex items-center gap-1.5 font-bold underline"><RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />Tentar novamente</button></div>}

            {loading && messageCount === 0 ? <MessageSkeleton /> : error && messageCount === 0 ? (
              <div className="flex min-h-[360px] flex-col items-center justify-center px-4 text-center">
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 text-rose-600"><MessageCircle className="h-5 w-5" aria-hidden="true" /></span>
                <h3 className="mt-4 text-sm font-bold text-slate-800">Não foi possível carregar o histórico.</h3>
                <button type="button" onClick={onRetry} className="mt-4 inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2"><RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />Tentar novamente</button>
              </div>
            ) : messageCount === 0 ? (
              <div className="flex min-h-[360px] flex-col items-center justify-center px-4 text-center">
                <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white text-emerald-700 shadow-sm ring-1 ring-slate-200"><MessageCircle className="h-6 w-6" aria-hidden="true" /></span>
                <h3 className="mt-4 text-base font-bold text-slate-800">Nenhuma conversa registrada ainda</h3>
                <p className="mt-2 max-w-sm text-sm leading-6 text-slate-500">Quando este colaborador conversar com o Agent Campo, as mensagens aparecerão aqui.</p>
              </div>
            ) : searchValue.trim() && !isSearchPending && availableGroups.length === 0 ? (
              <div className="flex min-h-[240px] flex-col items-center justify-center px-4 text-center">
                <Search className="h-7 w-7 text-slate-300" aria-hidden="true" />
                <h3 className="mt-3 text-sm font-bold text-slate-700">Nenhuma correspondência nas datas e mensagens carregadas</h3>
                <p className="mt-1 max-w-md text-xs leading-5 text-slate-500">A busca considera somente mensagens e datas já carregadas{hasIncompleteHistory ? '; carregue mensagens anteriores para ampliar os resultados.' : '.'}</p>
                <button type="button" onClick={() => onSearchChange('')} className="mt-3 rounded-lg px-3 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500">Limpar busca</button>
              </div>
            ) : selectedGroup ? (
              <div className="mx-auto w-full max-w-4xl pb-4">
                <h3 className="mx-auto mb-4 w-fit max-w-full rounded-full border border-slate-200/80 bg-white/95 px-4 py-1.5 text-center text-[11px] font-bold text-slate-600 shadow-sm">{selectedGroup.label}</h3>
                {hasIncompleteHistory && <p className="mb-4 text-center text-[11px] leading-5 text-slate-500">Exibindo as mensagens carregadas desta data. Uma página pode terminar no meio do dia; carregue mensagens anteriores para completar o histórico.</p>}
                <motion.div key={selectedGroup.dateKey} initial={reduceMotion ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: reduceMotion ? 0 : 0.14, ease: 'easeOut' }}>
                  <div ref={messageListRef} role="list" aria-label="Mensagens da data selecionada" className="space-y-0">
                    <div aria-hidden="true" style={{ height: virtualRange.top }} />
                    {visibleMessages.map((message, visibleIndex) => {
                      const position = virtualRange.start + visibleIndex;
                      return <div key={message.id} data-message-index={position} data-message-id={message.id} className="pb-3 sm:pb-4">
                        <MessageBubble message={message} name={formatFullName(member.name)} searchValue={isSearchPending ? '' : deferredSearchValue} searchMatch={selectedMatchIds?.has(message.id) ?? false} activeOccurrence={activeOccurrence?.messageId === message.id ? activeOccurrence.occurrenceInMessage : null} position={position + 1} total={selectedMessages.length} accessToken={accessToken} organizationId={organizationId} />
                      </div>;
                    })}
                    <div aria-hidden="true" style={{ height: virtualRange.bottom }} />
                  </div>
                </motion.div>
              </div>
            ) : null}
          </div>

          <div className="pointer-events-none absolute inset-x-0 bottom-4 z-10 flex justify-center px-4">
            <AnimatePresence initial={false}>
              {showJumpToLatest && <motion.button type="button" aria-label="Ir para mensagens mais recentes" onClick={jumpToLatest} initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.94 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.96 }} transition={{ duration: reduceMotion ? 0 : 0.18, ease: 'easeOut' }} className="pointer-events-auto inline-flex min-h-11 max-w-full items-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 shadow-lg shadow-slate-900/10 transition-colors hover:bg-emerald-50 hover:text-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2">
                <ChevronDown className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
                <span className="truncate">Ir para mensagens mais recentes</span>
              </motion.button>}
            </AnimatePresence>
          </div>

        </main>
      </div>
    </div>
  );
}

function MemberSummary({ member }: { member: TeamMember }) {
  return <div className="flex shrink-0 items-center gap-3 border-b border-slate-100 px-5 py-4 md:py-5">
    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-700 text-xs font-bold text-white">{getInitials(member.name)}</span>
    <div className="min-w-0 flex-1">
      <p className="truncate text-sm font-bold text-slate-900">{formatFullName(member.name)}</p>
      <p className="truncate text-xs font-medium text-slate-500">{teamPhoneDisplay(member)}</p>
    </div>
  </div>;
}

function DateSkeleton() {
  return <div className="space-y-2 px-2" aria-hidden="true">{Array.from({ length: 4 }, (_, index) => <LoadingSkeleton key={index} className="h-9 rounded-xl" />)}</div>;
}

function MessageSkeleton() {
  return <div aria-label="Carregando mensagens" role="status" className="mx-auto flex w-full max-w-4xl flex-col gap-4 py-2">
    <LoadingSkeleton className="h-8 w-36 self-center rounded-full" />
    <LoadingSkeleton className="h-28 w-[88%] rounded-2xl sm:w-[68%]" />
    <LoadingSkeleton className="h-24 w-[88%] self-end rounded-2xl sm:w-[68%]" />
    <LoadingSkeleton className="h-20 w-[80%] rounded-2xl sm:w-[58%]" />
    <LoadingSkeleton className="h-24 w-[84%] self-end rounded-2xl sm:w-[62%]" />
  </div>;
}

type ConversationHistoryDialogProps = {
  key?: string | number;
  accessToken: string;
  organizationId: string;
  membershipId: string;
  member: TeamMember;
  refreshSignal?: number;
  onClose(): void;
};

function getCachedConversationPages(organizationId: string, membershipId: string): ConversationMessagePage[] {
  const pages: ConversationMessagePage[] = [];
  const seenCursors = new Set<string>();
  let cursor: string | undefined;
  for (let index = 0; index < 500; index += 1) {
    const key = dashboardKeys.conversationMessages(organizationId, membershipId, cursor);
    const page = dashboardDataCache.getSnapshot<ConversationMessagePage>(key).data;
    if (!page) break;
    pages.push(page);
    if (!page.nextCursor || seenCursors.has(page.nextCursor)) break;
    seenCursors.add(page.nextCursor);
    cursor = page.nextCursor;
  }
  return pages;
}

export function ConversationHistoryDialog(props: ConversationHistoryDialogProps) {
  return <ConversationHistoryDialogSession key={JSON.stringify([props.organizationId, props.membershipId])} {...props} />;
}

function ConversationHistoryDialogSession({ accessToken, organizationId, membershipId, member, refreshSignal = 0, onClose }: ConversationHistoryDialogProps) {
  const firstKey = useMemo(() => dashboardKeys.conversationMessages(organizationId, membershipId), [organizationId, membershipId]);
  const savedView = getConversationHistoryViewState(organizationId, membershipId);
  const [pages, setPages] = useState<ConversationMessagePage[]>(() => getCachedConversationPages(organizationId, membershipId));
  const [loading, setLoading] = useState(() => dashboardDataCache.getSnapshot<ConversationMessagePage>(firstKey).data === undefined);
  const [loadError, setLoadError] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [paginationError, setPaginationError] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [manualRefreshSignal, setManualRefreshSignal] = useState(0);
  const [activeDateKey, setActiveDateKey] = useState(savedView?.dateKey ?? '');
  const [newMessageDateKeys, setNewMessageDateKeys] = useState<string[]>([]);
  const [searchValue, setSearchValue] = useState(savedView?.search ?? '');
  const timelineRef = useRef<HTMLDivElement>(null);
  const preserveScrollRef = useRef<{ top: number; height: number } | null>(null);
  const followNewestRef = useRef(false);
  const automaticBackfillStartedRef = useRef(false);
  const pagesRef = useRef(pages);
  const refreshGenerationRef = useRef(0);
  const historyRefreshInFlightRef = useRef(false);
  const [historyRefreshing, setHistoryRefreshing] = useState(false);
  const showToast = useCallback((kind: 'success' | 'error' | 'info' | 'warning', title: string, message: string) => {
    showDashboardToast({ kind, title, message });
  }, []);
  const refreshSignalKey = `${refreshSignal}:${manualRefreshSignal}`;
  const lastRefreshSignalRef = useRef(refreshSignalKey);
  const lastManualRefreshSignalRef = useRef(manualRefreshSignal);
  const lastActiveDateRef = useRef('');
  const activeDateKeyRef = useRef(activeDateKey);
  const messages = useMemo(() => mergeConversationMessagePages(pages), [pages]);
  const groups = useMemo(() => groupConversationMessagesByDate(messages), [messages]);
  const cursor = pages.at(-1)?.nextCursor ?? null;

  useEffect(() => { pagesRef.current = pages; }, [pages]);
  useEffect(() => { activeDateKeyRef.current = activeDateKey; }, [activeDateKey]);

  useEffect(() => {
    let cancelled = false;
    setLoadError(false);
    setLoading(pages.length === 0);
    void dashboardDataCache.fetch(
      firstKey,
      () => listConversationMessages(accessToken, organizationId, membershipId, { limit: 50 }),
      retryCount > 0,
    ).then((page) => {
      if (cancelled) return;
      const currentPages = pagesRef.current;
      const snapshotPages = currentPages.length > 1 ? [page, ...currentPages.slice(1)] : [page];
      const reconciledPages = reconcileRefreshedConversationPages(snapshotPages, currentPages);
      pagesRef.current = reconciledPages;
      setPages(reconciledPages);
      setLoadError(false);
    }).catch(() => {
      if (!cancelled) setLoadError(true);
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [accessToken, organizationId, membershipId, firstKey, retryCount]);

  useEffect(() => {
    if (loading || loadError || pages.length === 0 || automaticBackfillStartedRef.current) return;
    automaticBackfillStartedRef.current = true;
    if (cursor) void loadOlder(true);
  }, [cursor, loadError, loading, pages.length]);

  useEffect(() => {
    if (refreshSignalKey === lastRefreshSignalRef.current) return undefined;
    lastRefreshSignalRef.current = refreshSignalKey;
    const isManualRefresh = manualRefreshSignal !== lastManualRefreshSignalRef.current;
    lastManualRefreshSignalRef.current = manualRefreshSignal;
    const generation = ++refreshGenerationRef.current;
    historyRefreshInFlightRef.current = true;
    setHistoryRefreshing(true);
    const previousAgentIds = new Set(mergeConversationMessagePages(pagesRef.current)
      .filter((message) => message.author === 'AGENT').map((message) => message.id));
    const previousMessages = mergeConversationMessagePages(pagesRef.current);
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const refresh = async (attempt: number) => {
      setLoadError(false);
      try {
        const refreshedPages = await refreshConversationMessagePages(pagesRef.current, (pageCursor) => {
          const pageKey = dashboardKeys.conversationMessages(organizationId, membershipId, pageCursor);
          return dashboardDataCache.fetch(pageKey,
            () => listConversationMessages(accessToken, organizationId, membershipId, { limit: 50, ...(pageCursor ? { cursor: pageCursor } : {}) }),
            true);
        });
        if (cancelled || refreshGenerationRef.current !== generation) return;

        const timeline = timelineRef.current;
        if (timeline) {
          followNewestRef.current = timeline.scrollHeight - timeline.clientHeight - timeline.scrollTop <= 80;
        }
        const reconciledPages = reconcileRefreshedConversationPages(refreshedPages, pagesRef.current);
        pagesRef.current = reconciledPages;
        setPages(reconciledPages);
        setLoadError(false);
        const newDates = findNewConversationDateKeys(previousMessages, mergeConversationMessagePages(reconciledPages), activeDateKeyRef.current);
        if (newDates.length) setNewMessageDateKeys((current) => [...new Set([...current, ...newDates])]);

        const hasNewAgentMessage = mergeConversationMessagePages(refreshedPages)
          .some((message) => message.author === 'AGENT' && !previousAgentIds.has(message.id));
        if (!hasNewAgentMessage && attempt === 0) {
          retryTimer = setTimeout(() => { void refresh(1); }, 1_200);
        } else {
          historyRefreshInFlightRef.current = false;
          setHistoryRefreshing(false);
          if (isManualRefresh) showToast('success', 'Histórico atualizado', 'As mensagens mais recentes foram carregadas.');
        }
      } catch {
        if (!cancelled && refreshGenerationRef.current === generation) {
          setLoadError(true);
          historyRefreshInFlightRef.current = false;
          setHistoryRefreshing(false);
          if (isManualRefresh) showToast('error', 'Não foi possível atualizar o histórico', 'As mensagens já carregadas foram preservadas. Tente novamente.');
        }
      }
    };

    void refresh(0);
    return () => {
      cancelled = true;
      refreshGenerationRef.current += 1;
      historyRefreshInFlightRef.current = false;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [accessToken, firstKey, membershipId, organizationId, refreshSignalKey]);

  useLayoutEffect(() => {
    const timeline = timelineRef.current;
    const preserved = preserveScrollRef.current;
    if (timeline && preserved) {
      timeline.scrollTop = scrollTopAfterPrepending(preserved.top, preserved.height, timeline.scrollHeight);
      preserveScrollRef.current = null;
    }
    if (timeline && followNewestRef.current) {
      timeline.scrollTop = timeline.scrollHeight;
      followNewestRef.current = false;
      return;
    }
    const activeDateExists = groups.some((group) => group.dateKey === activeDateKey);
    const latestDateKey = groups.at(-1)?.dateKey ?? '';
    const selectedDateKey = activeDateExists ? activeDateKey : !activeDateKey || !cursor ? latestDateKey : activeDateKey;
    if (selectedDateKey && selectedDateKey !== activeDateKey) setActiveDateKey(selectedDateKey);
    if (timeline && selectedDateKey && selectedDateKey !== lastActiveDateRef.current) {
      const openingHistory = lastActiveDateRef.current === '';
      lastActiveDateRef.current = selectedDateKey;
      timeline.scrollTop = openingHistory ? timeline.scrollHeight : 0;
    }
  }, [activeDateKey, cursor, groups, messages]);

  useEffect(() => {
    setConversationHistoryViewState(organizationId, membershipId, { dateKey: activeDateKey, search: searchValue });
  }, [activeDateKey, membershipId, organizationId, searchValue]);

  async function loadOlder(loadAllPages = false) {
    if (!cursor || loadingOlder) return;
    setLoadingOlder(true);
    setPaginationError(false);
    try {
      if (loadAllPages) {
        const allPages = await loadAllConversationMessagePages(pagesRef.current, (pageCursor) => {
          const pageKey = dashboardKeys.conversationMessages(organizationId, membershipId, pageCursor);
          return dashboardDataCache.fetch(pageKey,
            () => listConversationMessages(accessToken, organizationId, membershipId, { limit: 50, cursor: pageCursor }));
        });
        const timeline = timelineRef.current;
        if (timeline) preserveScrollRef.current = { top: timeline.scrollTop, height: timeline.scrollHeight };
        pagesRef.current = allPages;
        setPages(allPages);
      } else {
        const pageKey = dashboardKeys.conversationMessages(organizationId, membershipId, cursor);
        const page = await dashboardDataCache.fetch(
          pageKey,
          () => listConversationMessages(accessToken, organizationId, membershipId, { limit: 50, cursor }),
        );
        const timeline = timelineRef.current;
        if (timeline) preserveScrollRef.current = { top: timeline.scrollTop, height: timeline.scrollHeight };
        pagesRef.current = [...pagesRef.current, page];
        setPages(pagesRef.current);
      }
    } catch {
      preserveScrollRef.current = null;
      setPaginationError(true);
    } finally {
      setLoadingOlder(false);
    }
  }

  function jumpToDate(dateKey: string) {
    if (!groups.some((group) => group.dateKey === dateKey)) return;
    activeDateKeyRef.current = dateKey;
    startTransition(() => setActiveDateKey(dateKey));
    setNewMessageDateKeys((current) => current.filter((newDateKey) => newDateKey !== dateKey));
  }

  function requestRefresh() {
    if (historyRefreshInFlightRef.current || loading) return;
    historyRefreshInFlightRef.current = true;
    setHistoryRefreshing(true);
    setManualRefreshSignal((value) => value + 1);
  }

  function changeSearch(value: string) {
    setSearchValue(value);
  }

  return <DashboardModal dialogId="conversation-history-dialog" titleId="conversation-history-title" onClose={onClose} variant="wide">
    <ConversationHistoryPanel
      accessToken={accessToken}
      organizationId={organizationId}
      member={member}
      groups={groups}
      loading={loading}
      error={loadError ? 'failed' : null}
      hasOlder={cursor !== null}
      loadingOlder={loadingOlder}
      paginationError={paginationError ? 'failed' : null}
      onRetry={() => setRetryCount((count) => count + 1)}
      onLoadOlder={() => void loadOlder(true)}
      onJumpToDate={jumpToDate}
      searchValue={searchValue}
      onSearchChange={changeSearch}
      hasIncompleteHistory={cursor !== null}
      onClose={onClose}
      onRefresh={requestRefresh}
      refreshing={historyRefreshing}
      activeDateKey={activeDateKey}
      newMessageDateKeys={newMessageDateKeys}
      timelineRef={timelineRef}
    />
  </DashboardModal>;
}
