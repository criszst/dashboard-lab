import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { BarChart3, BriefcaseBusiness, CalendarClock, Check, ChevronLeft, ChevronRight, Columns3, Download, LayoutList, MoreHorizontal, Move, Pencil, Plus, RotateCcw, Search, Tags, Users, X } from "lucide-react";
import type { DashboardSession } from "../../auth/api";
import { getTeamMembers } from "../../auth/api";
import type { TeamMember } from "../../dashboard/team";
import { CRMNewDealServerModal } from "./CRMNewDealServerModal";
import { CRMImportExportModal } from "./CRMImportExportModal";
import { CRMServerStageColumn } from "./CRMServerStageColumn";
import { CRMServerDealDetailModal } from "./CRMServerDealDetailModal";
import { CRMServerToolbar } from "./CRMServerToolbar";
import { CRMServerListView } from "./CRMServerListView";
import { CRMCustomerCard } from "./CRMCustomerCard";
import { CRMCustomerLifecyclePanel } from "./CRMCustomerLifecyclePanel";
import { CRMCustomerOwnerCombobox } from "./CRMCustomerOwnerCombobox";
import { CRMFinishedDealsView } from "./CRMFinishedDealsView";
import { CRMServerGanttView } from "./CRMServerGanttView";
import { CRMExecutivePanel } from "./CRMExecutivePanel";
import { CRMPortal } from "./CRMPortal";
import { CRMTagManager } from "./CRMTagManager";
import { CRMColorPicker, CRM_COLOR_PALETTE } from "./CRMColorPicker";
import { buildCrmDealWhatsAppLink, crmDealLink } from "../../dashboard/crm/share";
import { resolveCrmDealModalMode, type CrmDealModalMode } from "../../dashboard/crm/deal-modal-mode";
import { mergeCrmDealPatch } from "../../dashboard/crm/deal-save";
import { saveCrmDealEdit } from "../../dashboard/crm/deal-edit-save";
import { CRM_UI_FEATURES } from "../../dashboard/crm/features";
import { BRAZILIAN_STATES } from "../../dashboard/crm/brazilian-states";
import { formatCrmPhoneInput, normalizeCrmPhoneInput, validateCrmEmailInput, validateCrmPhoneInput } from "../../dashboard/crm/phone-input";
import { loadCrmExecutiveData, loadCrmGoalsData } from "../../dashboard/crm/commercial-loader";
import { loadAllCrmPages, loadCustomerDeals, matchesDealSearch } from "../../dashboard/crm/customer-filter";
import { findExactCrmCustomerNames, normalizeCrmCustomerName } from "../../dashboard/crm/customer-name";
import {
  createCrmClient, type CrmActivity, type CrmContact, type CrmCustomer, type CrmDealRecord,
  type CrmFarm, type CrmGoal, type CrmPipeline, type CrmStage, type CrmTag,
} from "../../dashboard/crm/api";
import { createCrmImportClient } from "../../dashboard/crm/imports";
import { showDashboardMessageToast, showDashboardToast } from "../../dashboard/toasts";
import { isOrganizationOwner, loadMembersForRole } from "../../dashboard/role-scope";
import { loadCrmBaseSections } from "../../dashboard/crm/base-loader";
import { filterFinishedDeals } from "../../dashboard/crm/finished-deals";
import { toggleCustomerMenu } from "../../dashboard/crm/customer-menu";
import { buildCrmCustomerProfilePatch, resolveCrmCustomerRecord } from "../../dashboard/crm/customer-profile";
import { formatFullName, formatShortName } from "../../dashboard/user-name";

type Props = { accessToken: string; session: DashboardSession };
type Tab = "pipeline" | "finalizados" | "clientes" | "atividades" | "metas" | "metricas";
type Page<T> = { items: T[]; nextCursor: string | null };
type Row = Record<string, unknown>;

const input = "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 outline-none focus:border-[#00a83e] focus:ring-2 focus:ring-[#00a83e]/15";
const primary = "inline-flex items-center justify-center gap-2 rounded-xl bg-[#00a83e] px-4 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50";
const secondary = "inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50";

export function crmViewAccess(session: DashboardSession) {
  return session.organization.dashboardAccessMode === "FULL"
    && session.organization.capabilities?.intelligentCrm === true
    && session.organization.roles.some((role) => role === "OWNER" || role === "SELLER");
}

function apiMessage(error: unknown) {
  const api = error as { status?: number; code?: string; message?: string };
  if (api.status === 401) return "Sua sessão expirou. Atualize a página e entre novamente.";
  if (api.status === 403) return "Seu acesso atual não permite esta ação no CRM.";
  if (api.status === 404) return "O registro não foi encontrado ou não está disponível nesta organização.";
  if (api.status === 409) return "Os dados mudaram desde a última atualização. Atualize e tente novamente.";
  return api.message || "Não foi possível concluir a operação.";
}

// Formatting only: preserve the server's decimal string and never calculate money in JS.
function brl(value: string | null | undefined) {
  if (value == null || value === "") return "Sem valor";
  if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)) return "Valor inválido";
  const [whole, fraction] = value.split(".");
  return `R$ ${BigInt(whole!).toLocaleString("pt-BR")},${(fraction ?? "00").padEnd(2, "0")}`;
}

function monthPeriod() {
  const today = dateInSaoPaulo(new Date());
  const [year, month] = today.split("-").map(Number);
  return { from: `${today.slice(0, 7)}-01`, to: new Date(Date.UTC(year!, month!, 1)).toISOString().slice(0, 10) };
}

function dateInSaoPaulo(value: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(value);
  const field = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${field("year")}-${field("month")}-${field("day")}`;
}

function saoPauloMidnightUtc(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  const naiveUtc = Date.UTC(year!, month! - 1, day!);
  const localAtNaiveUtc = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(naiveUtc));
  const part = (type: string) => Number(localAtNaiveUtc.find((item) => item.type === type)?.value ?? 0);
  const representedUtc = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second"));
  const offset = representedUtc - naiveUtc;
  return new Date(naiveUtc - offset).toISOString();
}

function Banner({ children, error = false }: { children: React.ReactNode; error?: boolean }) {
  return <div role={error ? "alert" : "status"} className={`rounded-xl border p-4 text-sm ${error ? "border-rose-200 bg-rose-50 text-rose-800" : "border-slate-200 bg-white text-slate-600"}`}>{children}</div>;
}

function CrmSkeleton() {
  return <div role="status" aria-label="Carregando CRM" aria-busy="true" className="space-y-4"><div className="rounded-2xl border border-slate-100 bg-white p-3 sm:p-4"><div className="flex gap-2"><div className="ceruti-skeleton h-9 flex-1 rounded-lg" /><div className="ceruti-skeleton hidden h-9 w-64 rounded-lg lg:block" /><div className="ceruti-skeleton h-9 w-28 rounded-lg" /></div><div className="mt-3 flex flex-wrap gap-2 border-t border-slate-100 pt-3"><div className="ceruti-skeleton h-9 w-72 rounded-lg" />{Array.from({ length: 4 }, (_, index) => <div key={index} className="ceruti-skeleton h-9 w-32 rounded-lg" />)}</div></div><div className="flex gap-4 overflow-hidden">{Array.from({ length: 4 }, (_, column) => <div key={column} className="w-[min(19rem,calc(100vw-3rem))] shrink-0 rounded-2xl border border-slate-100 bg-slate-50/80 p-3 sm:w-80"><div className="flex items-center gap-2 border-b border-slate-100 pb-3"><div className="ceruti-skeleton h-6 w-1 rounded-full" /><div className="ceruti-skeleton h-5 w-36 rounded" /></div>{Array.from({ length: 2 }, (_, card) => <div key={card} className="mt-3 min-h-56 space-y-3 rounded-xl border border-slate-100 bg-white p-3.5"><div className="ceruti-skeleton h-4 w-24 rounded-full" /><div className="ceruti-skeleton h-5 w-11/12 rounded" /><div className="ceruti-skeleton h-3 w-3/4 rounded" /><div className="ceruti-skeleton h-3 w-1/2 rounded" /><div className="ceruti-skeleton mt-5 h-6 w-2/3 rounded" /><div className="ceruti-skeleton h-3 w-5/6 rounded" /></div>)}</div>)}</div><span className="sr-only">Carregando oportunidades desta organização.</span></div>;
}

function CrmResultsSkeleton({ viewMode, stages }: { viewMode: "kanban" | "lista" | "gantt"; stages: CrmStage[] }) {
  if (viewMode === "kanban") return <div role="status" aria-label="Atualizando oportunidades" aria-busy="true" className="flex gap-4 overflow-hidden pb-3">
    {stages.map((stage) => <section key={stage.id} aria-label={`Carregando etapa ${stage.name}`} className="w-[min(19rem,calc(100vw-3rem))] shrink-0 rounded-2xl border border-slate-200 bg-slate-50/80 p-3 sm:w-80">
      <div className="flex items-center gap-2 border-b border-slate-200 pb-3"><span className="h-3 w-3 rounded-full bg-slate-200" /><div className="ceruti-skeleton h-4 w-32 rounded" /></div>
      {[0, 1].map((item) => <article key={item} className="mt-3 flex min-h-[22rem] flex-col gap-3 rounded-xl border border-slate-100 bg-white p-3.5">
        <div className="ceruti-skeleton h-4 w-16 rounded-full" /><div className="ceruti-skeleton h-5 w-4/5 rounded" />
        <div className="ceruti-skeleton h-3 w-2/3 rounded" /><div className="ceruti-skeleton h-3 w-3/4 rounded" />
        <div className="mt-auto border-t border-slate-100 pt-3"><div className="ceruti-skeleton h-3 w-24 rounded" /><div className="ceruti-skeleton mt-2 h-5 w-32 rounded" /></div>
        <div className="ceruti-skeleton h-2 w-full rounded-full" /><div className="flex justify-end gap-2"><div className="ceruti-skeleton h-7 w-16 rounded" /><div className="ceruti-skeleton h-7 w-24 rounded" /></div>
      </article>)}
    </section>)}<span className="sr-only">Atualizando os resultados dos filtros.</span>
  </div>;
  return <div role="status" aria-label="Atualizando oportunidades" aria-busy="true" className="overflow-hidden rounded-2xl border border-slate-200 bg-white p-4">
    {viewMode === "lista" && <div className="mb-4 grid grid-cols-6 gap-4 border-b border-slate-100 pb-3">{Array.from({ length: 6 }, (_, index) => <div key={index} className="ceruti-skeleton h-3 rounded" />)}</div>}
    <div className="space-y-3">{Array.from({ length: 7 }, (_, index) => <div key={index} className="grid grid-cols-2 gap-4 border-b border-slate-100 pb-3 md:grid-cols-6">{Array.from({ length: viewMode === "lista" ? 6 : 2 }, (_, cell) => <div key={cell} className={`ceruti-skeleton h-4 rounded ${cell === 0 ? "w-4/5" : "w-3/5"}`} />)}</div>)}</div>
    <span className="sr-only">Atualizando os resultados dos filtros.</span>
  </div>;
}

export function CRMServerView({ accessToken, session }: Props) {
  const organizationId = session.organization.id;
  const membershipId = session.organization.membershipId;
  const isOwner = isOrganizationOwner(session.organization.roles);
  const isSeller = session.organization.roles.includes("SELLER");
  const canManagePipelineConfiguration = isOwner || isSeller;
  const canManageCustomerRecords = session.organization.roles.some((role) => role === "OWNER" || role === "SELLER");
  const client = useMemo(() => createCrmClient({ accessToken, organizationId }), [accessToken, organizationId]);
  const importClient = useMemo(() => createCrmImportClient({ accessToken, organizationId }), [accessToken, organizationId]);
  const [tab, setTab] = useState<Tab>("pipeline");
  const [pipeline, setPipeline] = useState<CrmPipeline | null>(null);
  const [stages, setStages] = useState<CrmStage[]>([]);
  const [stageCatalog, setStageCatalog] = useState<CrmStage[]>([]);
  const [deals, setDeals] = useState<Page<CrmDealRecord>>({ items: [], nextCursor: null });
  const [closedDeals, setClosedDeals] = useState<CrmDealRecord[]>([]);
  const [archivedDeals, setArchivedDeals] = useState<Page<CrmDealRecord>>({ items: [], nextCursor: null });
  const [finishedOutcomeFilter, setFinishedOutcomeFilter] = useState<"ALL" | "WON" | "LOST">("ALL");
  const [customers, setCustomers] = useState<Page<CrmCustomer>>({ items: [], nextCursor: null });
  const [customerArchivedFilter, setCustomerArchivedFilter] = useState<"active" | "archived">("active");
  const [dealFarms, setDealFarms] = useState<CrmFarm[]>([]);
  const [dealContacts, setDealContacts] = useState<CrmContact[]>([]);
  const [tags, setTags] = useState<CrmTag[]>([]);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [teamLoading, setTeamLoading] = useState(false);
  const [teamError, setTeamError] = useState(false);
  const [activities, setActivities] = useState<Page<CrmActivity>>({ items: [], nextCursor: null });
  const [goals, setGoals] = useState<CrmGoal[]>([]);
  const [performance, setPerformance] = useState<Row[]>([]);
  const [metrics, setMetrics] = useState<Row | null>(null);
  const [pipelineMetrics, setPipelineMetrics] = useState<Row[]>([]);
  const [salespeople, setSalespeople] = useState<Row[]>([]);
  const [executiveRecords, setExecutiveRecords] = useState<CrmDealRecord[]>([]);
  const [executiveLoading, setExecutiveLoading] = useState(false);
  const [executiveError, setExecutiveError] = useState(false);
  const [executiveReloadKey, setExecutiveReloadKey] = useState(0);
  const executiveRequestRef = useRef(0);
  const [loading, setLoading] = useState(true);
  const [filterLoading, setFilterLoading] = useState(false);
  const loadedRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [dealAction, setDealAction] = useState<"move" | "transfer" | "close" | "reopen" | "correct" | "archive" | "tags" | null>(null);
  const [savingDeal, setSavingDeal] = useState(false);
  const [error, setError] = useState("");
  const [finishedLoadError, setFinishedLoadError] = useState("");
  const setNotice = useCallback((message: string) => { if (message) showDashboardMessageToast(message); }, []);
  const [savingDealId, setSavingDealId] = useState<string | null>(null);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState("");
  const [ownerFilter, setOwnerFilter] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [tagFilter, setTagFilter] = useState("");
  const [customerFilter, setCustomerFilter] = useState("");
  const [closeFrom, setCloseFrom] = useState("");
  const [closeTo, setCloseTo] = useState("");
  const [clearFinishedFiltersVersion, setClearFinishedFiltersVersion] = useState(0);
  const [viewMode, setViewMode] = useState<"kanban" | "lista" | "gantt">("kanban");
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropStageId, setDropStageId] = useState<string | null>(null);
  const boardScrollRef = useRef<HTMLDivElement>(null);
  const boardPanRef = useRef<{ pointerId: number; startX: number; scrollLeft: number } | null>(null);
  const [isBoardPanning, setIsBoardPanning] = useState(false);
  const movingRef = useRef(new Set<string>());
  const [activityStatus, setActivityStatus] = useState("");
  const [activityDue, setActivityDue] = useState("");
  const [period, setPeriod] = useState(monthPeriod);
  const [activeDeal, setActiveDeal] = useState<CrmDealRecord | null>(null);
  const [activeDealMode, setActiveDealMode] = useState<CrmDealModalMode>("view");
  const [selectedCustomer, setSelectedCustomer] = useState<string | null>(null);
  const [selectedCustomerRecord, setSelectedCustomerRecord] = useState<CrmCustomer | null>(null);
  const [selectedCustomerDetailsId, setSelectedCustomerDetailsId] = useState<string | null>(null);
  const [addCustomerPhoneRequest, setAddCustomerPhoneRequest] = useState<{ customerId: string; requestId: number } | null>(null);
  const addCustomerPhoneRequestRef = useRef(0);
  const [farms, setFarms] = useState<CrmFarm[]>([]);
  const [contacts, setContacts] = useState<Row[]>([]);
  const [composer, setComposer] = useState<"deal" | "customer" | "activity" | "goal" | "tag" | null>(null);
  const customerCreateKeysRef = useRef(new Map<string, string>());
  const tagCreateKeysRef = useRef(new Map<string, string>());
  const [stageConfigOpen, setStageConfigOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const commercialRequestRef = useRef(0);
  const dealRequestRef = useRef(0);
  const dealFarmRequestRef = useRef(0);
  const activeDealRequestRef = useRef(0);
  const activeDealIdRef = useRef<string | null>(null);
  const activeDealModeRef = useRef<CrmDealModalMode>("view");
  const dealActionLockRef = useRef(false);
  const savingDealLockRef = useRef(false);
  const organizationIdRef = useRef(organizationId);
  const clientRef = useRef(client);
  const activeDealRef = useRef(activeDeal);
  organizationIdRef.current = organizationId;
  clientRef.current = client;
  activeDealRef.current = activeDeal;
  const teamByMembership = useMemo(() => new Map(team.map((member): [string, TeamMember] => [member.membershipId, member])), [team]);
  const pipelineMetricsByStage = useMemo(() => new Map(pipelineMetrics.map((metric): [string, Row] => [String(metric.stageId ?? ''), metric])), [pipelineMetrics]);
  const pipelineRef = useRef(pipeline);
  const stageCatalogRef = useRef(stageCatalog);
  pipelineRef.current = pipeline;
  stageCatalogRef.current = stageCatalog;
  const customerListRequestRef = useRef(0);
  const selectedCustomerRequestRef = useRef(0);
  const dealDetailCacheRef = useRef(new Map<string, CrmDealRecord>());
  const auxiliaryOrganizationRef = useRef<string | null>(null);
  const dealQuery = { ...(isOwner && ownerFilter ? { ownerMembershipId: ownerFilter } : !isOwner && isSeller ? { ownerMembershipId: membershipId } : {}), ...(priorityFilter ? { priority: priorityFilter as "LOW" | "NORMAL" | "HIGH" | "URGENT" } : {}), ...(tagFilter ? { tagId: tagFilter } : {}), ...(tab !== "finalizados" && closeFrom ? { expectedCloseFrom: closeFrom } : {}), ...(tab !== "finalizados" && closeTo ? { expectedCloseTo: closeTo } : {}) };
  const filtersKey = JSON.stringify([search, ownerFilter, priorityFilter, tagFilter, customerFilter, closeFrom, closeTo]);
  const filtersKeyRef = useRef(filtersKey);
  filtersKeyRef.current = filtersKey;

  const beginBoardPan = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "mouse" || event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest("article,button,select,input,textarea,a,summary,details,[role='button'],[data-no-board-pan='true']")) return;
    const board = event.currentTarget;
    boardPanRef.current = { pointerId: event.pointerId, startX: event.clientX, scrollLeft: board.scrollLeft };
    board.setPointerCapture(event.pointerId);
    setIsBoardPanning(true);
  };
  const moveBoardPan = (event: React.PointerEvent<HTMLDivElement>) => {
    const pan = boardPanRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.currentTarget.scrollLeft = pan.scrollLeft - (event.clientX - pan.startX);
  };
  const endBoardPan = (event: React.PointerEvent<HTMLDivElement>) => {
    if (boardPanRef.current?.pointerId !== event.pointerId) return;
    boardPanRef.current = null;
    setIsBoardPanning(false);
  };
  const scrollBoard = (direction: -1 | 1) => {
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    boardScrollRef.current?.scrollBy({ left: direction * 560, behavior: reducedMotion ? "auto" : "smooth" });
  };

  useEffect(() => {
    if (!moreMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => { if (!moreMenuRef.current?.contains(event.target as Node)) setMoreMenuOpen(false); };
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") setMoreMenuOpen(false); };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => { document.removeEventListener("pointerdown", onPointerDown); document.removeEventListener("keydown", onKeyDown); };
  }, [moreMenuOpen]);

  const reportError = useCallback((e: unknown) => setError(apiMessage(e)), []);
  const loadTeam = useCallback(async () => {
    setTeamLoading(true); setTeamError(false);
    try {
      const items = await loadMembersForRole({
        roles: session.organization.roles,
        own: { membershipId, name: session.user?.name ?? 'Usuário', roles: session.organization.roles },
      }, async () => {
        const organizationMembers: TeamMember[] = [];
        let cursor: string | undefined;
        for (let page = 0; page < 10; page++) {
          const result = await getTeamMembers(accessToken, organizationId, { limit: 100, cursor });
          organizationMembers.push(...result.items.filter((m) => m.membershipStatus === "ACTIVE" && m.roles.some((r) => r === "OWNER" || r === "SELLER")));
          if (!result.nextCursor) break;
          cursor = result.nextCursor;
        }
        return organizationMembers;
      });
      setTeam(items);
    } catch (cause) { setTeamError(true); throw cause; }
    finally { setTeamLoading(false); }
  }, [accessToken, membershipId, organizationId, session.organization.roles, session.user?.name]);

  const loadDeals = useCallback(async (refreshAuxiliary = false) => {
    const request = ++dealRequestRef.current;
    if (loadedRef.current) setFilterLoading(true);
    const isClosedView = tab === "finalizados";
    if (isClosedView) setFinishedLoadError("");
    try {
    const cachedPipeline = pipelineRef.current;
    const pipelineResult = !refreshAuxiliary && cachedPipeline ? { pipeline: cachedPipeline, stages: stageCatalogRef.current } : await client.getPipeline();
    // Deal endpoint search can be narrower than the fields shown on the card (for example, customer name).
    // Fetch without q and match locally so a customer-name search doesn't discard the linked deal.
    const query = { pipelineId: pipelineResult.pipeline.id, limit: 100, ...dealQuery };
    const fetchOutcome = (outcome: "OPEN" | "WON" | "LOST") => {
      const fetchPage = (cursor?: string) => client.listDeals({ ...query, outcome, ...(cursor ? { cursor } : {}) });
      if (isClosedView || search.trim()) return loadAllCrmPages(fetchPage).then((items) => ({
        items: items.filter((record) => (!customerFilter || record.deal.customerId === customerFilter)
          && matchesDealSearch(record, search, teamByMembership.get(record.deal.ownerMembershipId)?.name ?? "")),
        nextCursor: null,
      }));
      return customerFilter ? loadCustomerDeals(fetchPage, customerFilter) : fetchPage();
    };
    const shouldLoadAuxiliary = refreshAuxiliary || auxiliaryOrganizationRef.current !== organizationId;
    const [openResult, wonResult, lostResult, tagResult, archivedResult, summaryResult] = await Promise.all([
      isClosedView ? Promise.resolve(null) : fetchOutcome("OPEN"),
      isClosedView ? fetchOutcome("WON") : Promise.resolve(null),
      isClosedView ? fetchOutcome("LOST") : Promise.resolve(null),
      shouldLoadAuxiliary ? client.listTags() : Promise.resolve(null),
      isClosedView && (isOwner || isSeller)
        ? search.trim()
          ? loadAllCrmPages((cursor) => client.listDeals({ ...query, archived: true, ...(cursor ? { cursor } : {}) })).then((items) => ({
            items: items.filter((record) => matchesDealSearch(record, search, teamByMembership.get(record.deal.ownerMembershipId)?.name ?? "")),
            nextCursor: null,
          }))
          : client.listDeals({ ...query, archived: true })
        : Promise.resolve(null),
      shouldLoadAuxiliary ? client.pipelineMetrics(pipelineResult.pipeline.id).catch(() => ({ asOf: "", items: [] })) : Promise.resolve(null),
    ]);
    if (request !== dealRequestRef.current || filtersKeyRef.current !== filtersKey) return;
    setPipeline(pipelineResult.pipeline);
    setStages(pipelineResult.stages.filter((s) => s.isActive));
    setStageCatalog(pipelineResult.stages);
    if (openResult) setDeals(openResult);
    if (isClosedView) {
      setArchivedDeals(archivedResult ?? { items: [], nextCursor: null });
      const wonItems = wonResult?.items ?? [];
      const lostItems = lostResult?.items ?? [];
      setClosedDeals([...wonItems, ...lostItems]);
    }
    if (tagResult) setTags(tagResult.items);
    if (summaryResult) setPipelineMetrics(summaryResult.items);
    if (shouldLoadAuxiliary) auxiliaryOrganizationRef.current = organizationId;
    } catch (cause) {
      if (isClosedView && request === dealRequestRef.current && filtersKeyRef.current === filtersKey) setFinishedLoadError(apiMessage(cause));
      throw cause;
    } finally { if (request === dealRequestRef.current && filtersKeyRef.current === filtersKey) setFilterLoading(false); }
  }, [client, tab, search, ownerFilter, priorityFilter, tagFilter, customerFilter, closeFrom, closeTo, isOwner, isSeller, membershipId, organizationId, teamByMembership]);
  const refreshPipelineConfiguration = async () => {
    const selectedOrganization = organizationId;
    const selectedClient = client;
    const result = await selectedClient.getPipeline();
    const summary = await selectedClient.pipelineMetrics(result.pipeline.id);
    if (organizationIdRef.current !== selectedOrganization || clientRef.current !== selectedClient) return;
    setPipeline(result.pipeline);
    setStageCatalog(result.stages);
    setStages(result.stages.filter((stage) => stage.isActive));
    setPipelineMetrics(summary.items);
  };
  const loadCustomers = useCallback(async () => {
    const request = ++customerListRequestRef.current;
    const page = await client.listCustomers({ limit: 100, ...(search.trim() ? { q: search.trim() } : {}), ...(customerArchivedFilter === "archived" ? { archived: true } : {}) });
    if (request === customerListRequestRef.current) setCustomers(page);
  }, [client, search, customerArchivedFilter]);
  const loadMoreDeals = async () => {
    if (!deals.nextCursor || !pipeline) return;
    const request = dealRequestRef.current; const key = filtersKey;
    try {
      const next = await client.listDeals({ pipelineId: pipeline.id, outcome: "OPEN", limit: 100, cursor: deals.nextCursor, ...dealQuery });
      if (request === dealRequestRef.current && key === filtersKeyRef.current) setDeals((previous) => ({ ...next, items: [...previous.items, ...next.items] }));
    } catch (e) { reportError(e); }
  };
  const loadMoreCustomers = async () => {
    if (!customers.nextCursor) return;
    const request = customerListRequestRef.current;
    try {
      const next = await client.listCustomers({ limit: 100, cursor: customers.nextCursor, ...(search.trim() ? { q: search.trim() } : {}), ...(customerArchivedFilter === "archived" ? { archived: true } : {}) });
      if (request === customerListRequestRef.current) setCustomers((previous) => ({ ...next, items: [...previous.items, ...next.items] }));
    } catch (e) { reportError(e); }
  };
  const loadMoreArchived = async () => {
    if (!archivedDeals.nextCursor || !pipeline || (!isOwner && !isSeller)) return;
    const request = dealRequestRef.current; const key = filtersKey;
    try {
      const next = await client.listDeals({ pipelineId: pipeline.id, archived: true, limit: 100, cursor: archivedDeals.nextCursor, ...dealQuery });
      if (request === dealRequestRef.current && key === filtersKeyRef.current) setArchivedDeals((previous) => ({ ...next, items: [...previous.items, ...next.items] }));
    } catch (e) { reportError(e); }
  };
  const loadActivities = useCallback(async () => {
    const query: Record<string, string | number | undefined> = { limit: 100 };
    if (isOwner && ownerFilter) query.ownerMembershipId = ownerFilter;
    if (activityStatus) query.status = activityStatus;
    if (activityDue === "OVERDUE") { query.status = "OPEN"; query.dueTo = new Date().toISOString(); }
    if (activityDue === "TODAY") {
      const today = dateInSaoPaulo(new Date());
      const [year, month, day] = today.split("-").map(Number);
      const tomorrow = new Date(Date.UTC(year!, month! - 1, day! + 1)).toISOString().slice(0, 10);
      query.dueFrom = saoPauloMidnightUtc(today); query.dueTo = saoPauloMidnightUtc(tomorrow);
    }
    setActivities(await client.listActivities(query));
  }, [client, isOwner, membershipId, ownerFilter, activityStatus, activityDue]);
  const loadMoreActivities = async () => {
    if (!activities.nextCursor) return;
    const query: Record<string, string | number | undefined> = { limit: 100, cursor: activities.nextCursor };
    if (isOwner && ownerFilter) query.ownerMembershipId = ownerFilter;
    if (activityStatus) query.status = activityStatus;
    if (activityDue === "OVERDUE") { query.status = "OPEN"; query.dueTo = new Date().toISOString(); }
    if (activityDue === "TODAY") {
      const today = dateInSaoPaulo(new Date());
      const [year, month, day] = today.split("-").map(Number);
      const tomorrow = new Date(Date.UTC(year!, month! - 1, day! + 1)).toISOString().slice(0, 10);
      query.dueFrom = saoPauloMidnightUtc(today); query.dueTo = saoPauloMidnightUtc(tomorrow);
    }
    try {
      const next = await client.listActivities(query);
      setActivities((previous) => ({ ...next, items: [...previous.items, ...next.items] }));
    } catch (e) { reportError(e); }
  };
  const loadExecutiveMetrics = useCallback(async () => {
    const request = ++commercialRequestRef.current;
    setMetrics(null); setPipelineMetrics([]); setSalespeople([]);
    const result = await loadCrmExecutiveData(client, period, pipeline?.id);
    if (request !== commercialRequestRef.current) return;
    setMetrics(result.metrics);
    setPipelineMetrics(result.pipelineMetrics);
    setSalespeople(result.people.map((person) => ({
      ...person, name: teamByMembership.get(String(person.ownerMembershipId ?? ''))?.name ?? "Consultor não disponível",
    })));
    if (result.errors.length) reportError(result.errors[0]);
  }, [client, period, teamByMembership, pipeline?.id, reportError]);
  const loadGoals = useCallback(async () => {
    const request = ++commercialRequestRef.current;
    setGoals([]); setPerformance([]);
    const result = await loadCrmGoalsData(client, period);
    if (request !== commercialRequestRef.current) return;
    setGoals(result.goals);
    setPerformance(result.performance);
    if (result.errors.length) reportError(result.errors[0]);
  }, [client, period, reportError]);

  const loadAll = useCallback(async () => {
    if (!crmViewAccess(session)) return;
    if (!loadedRef.current) setLoading(true); setError("");
    try {
      const result = await loadCrmBaseSections({ loadDeals: () => loadDeals(true), loadCustomers, loadTeam });
      if (result.errors.length) reportError(result.errors[0]);
    } finally { loadedRef.current = true; setLoading(false); }
  }, [session, loadDeals, loadCustomers, loadTeam, reportError]);
  useEffect(() => { void loadAll(); }, []);
  useEffect(() => {
    if (CRM_UI_FEATURES.activities && tab === "atividades") void loadActivities().catch(reportError);
    if (CRM_UI_FEATURES.goals && tab === "metas") void loadGoals().catch(reportError);
    if (tab === "metricas") void loadExecutiveMetrics().catch(reportError);
  }, [tab, loadActivities, loadGoals, loadExecutiveMetrics, reportError]);
  useEffect(() => {
    if (tab !== "metricas" || !pipeline) return;
    const request = ++executiveRequestRef.current;
    setExecutiveLoading(true); setExecutiveError(false);
    void loadAllCrmPages((cursor) => client.listDeals({ pipelineId: pipeline.id, outcome: "OPEN", limit: 100, ...(cursor ? { cursor } : {}) }))
      .then((items) => { if (request === executiveRequestRef.current) setExecutiveRecords(items); })
      .catch((cause) => { if (request === executiveRequestRef.current) { setExecutiveRecords([]); setExecutiveError(true); reportError(cause); } })
      .finally(() => { if (request === executiveRequestRef.current) setExecutiveLoading(false); });
    return () => { executiveRequestRef.current++; };
  }, [tab, pipeline?.id, client, reportError, executiveReloadKey]);
  useEffect(() => {
    if (!loadedRef.current) return;
    if (!["pipeline", "finalizados", "clientes"].includes(tab)) return;
    if (tab === "pipeline" || tab === "finalizados") setFilterLoading(true);
    const timer = window.setTimeout(() => void (tab === "clientes" ? loadCustomers() : loadDeals()).catch(reportError), 150);
    return () => window.clearTimeout(timer);
  }, [search, ownerFilter, priorityFilter, tagFilter, customerFilter, closeFrom, closeTo, tab, loadCustomers, loadDeals, reportError]);

  const reload = async () => {
    setError("");
    dealDetailCacheRef.current.clear();
    try {
      if (tab === "clientes") await loadCustomers();
      else if (tab === "atividades") await loadActivities();
      else if (tab === "metas" && CRM_UI_FEATURES.goals) await loadGoals();
      else if (tab === "metricas") { await loadExecutiveMetrics(); setExecutiveReloadKey((key) => key + 1); }
      else await loadDeals(true);
      if (activeDeal) await showDeal(activeDeal.deal.id);
    } catch (e) { reportError(e); }
  };
  const mutate = async (operation: () => Promise<unknown>, refresh: () => Promise<void>) => {
    setBusy(true); setError("");
    try { await operation(); await refresh(); return true; }
    catch (e) { reportError(e); return false; }
    finally { setBusy(false); }
  };
  const mutateDealAction = async (kind: NonNullable<typeof dealAction>, operation: () => Promise<unknown>, refresh: () => Promise<void>) => {
    if (dealActionLockRef.current || savingDealLockRef.current) return false;
    dealActionLockRef.current = true; setDealAction(kind); setError("");
    try { await operation(); await refresh(); return true; }
    catch (cause) {
      if (kind === "reopen" && (cause as { code?: string }).code === "CRM_REFERENCE_NOT_FOUND") setError("Não foi possível reabrir: o cliente está arquivado ou uma referência deste negócio deixou de estar disponível.");
      else {
        const api = cause as { status?: number; code?: string };
        const currentId = activeDealRef.current?.deal.id;
        if (api.status === 409 || api.code === "CRM_VERSION_CONFLICT") {
          dealDetailCacheRef.current.clear();
          if (currentId) await showDeal(currentId).catch(() => undefined);
          setError("A oportunidade mudou durante esta operação. Revise os dados atualizados e confirme novamente.");
        } else if (api.status === 403 || api.status === 404 || api.code === "CRM_ACTION_FORBIDDEN" || api.code === "CRM_DEAL_NOT_FOUND") {
          dealDetailCacheRef.current.clear();
          if (currentId && api.status !== 404 && api.code !== "CRM_DEAL_NOT_FOUND") await showDeal(currentId).catch(() => undefined);
          else if (currentId) closeDeal();
          setError(api.status === 403 || api.code === "CRM_ACTION_FORBIDDEN"
            ? "Sua permissão para esta oportunidade mudou. Os dados foram atualizados; confira as ações disponíveis."
            : "Esta oportunidade não está mais disponível na organização selecionada.");
        } else reportError(cause);
      }
      return false;
    }
    finally { dealActionLockRef.current = false; setDealAction(null); }
  };
  const changeActiveDealMode = (mode: CrmDealModalMode) => {
    crmServerDebug("modal-mode-change", { dealId: activeDealIdRef.current, mode });
    activeDealModeRef.current = mode;
    setActiveDealMode(mode);
  };
  const showDeal = async (id: string, requestedMode?: CrmDealModalMode) => {
    const request = ++activeDealRequestRef.current;
    dealFarmRequestRef.current++;
    const initial = dealDetailCacheRef.current.get(id) ?? deals.items.find((item) => item.deal.id === id) ?? null;
    const nextMode = resolveCrmDealModalMode(activeDealIdRef.current, activeDealModeRef.current, id, requestedMode);
    activeDealIdRef.current = id;
    activeDealModeRef.current = nextMode;
    setActiveDealMode(nextMode);
    setDealFarms([]);
    setDealContacts([]);
    // Render immediately from the list/cache. Detail, timeline and customer
    // relations are hydrated after the modal is visible, so a slow secondary
    // endpoint cannot make a click appear to do nothing.
    if (initial) setActiveDeal(initial);

    const detailResult = await Promise.resolve(client.getDeal(id)).then(
      (value) => ({ status: "fulfilled" as const, value }),
      (reason) => ({ status: "rejected" as const, reason }),
    );
    if (request !== activeDealRequestRef.current) return;
    if (detailResult.status === "rejected") {
      if (!initial) throw detailResult.reason;
      reportError(detailResult.reason);
      return;
    }
    const detail = detailResult.value;
    dealDetailCacheRef.current.set(detail.deal.id, detail);
    setActiveDeal(detail);

    const customerId = detail.deal.customerId;
    const [farmResult, contactResult] = await Promise.allSettled([
      customerId ? loadAllCrmPages((cursor) => client.listFarms(customerId, { limit: 100, ...(cursor ? { cursor } : {}) })) : Promise.resolve([]),
      customerId ? loadAllCrmPages((cursor) => client.listContacts({ customerId, limit: 100, ...(cursor ? { cursor } : {}) })) : Promise.resolve([]),
    ]);
    if (request !== activeDealRequestRef.current) return;
    const farmItems = farmResult.status === "fulfilled" ? farmResult.value.filter((farm) => farm.customerId === customerId) : [];
    if (detail.deal.farmId && customerId && !farmItems.some((farm) => farm.id === detail.deal.farmId)) {
      const linked = await client.getFarm(detail.deal.farmId).catch(() => null);
      if (request !== activeDealRequestRef.current) return;
      if (linked?.organizationId === organizationId && linked.customerId === customerId) farmItems.push(linked);
    }
    setDealFarms(farmItems);
    setDealContacts(contactResult.status === "fulfilled" ? contactResult.value : []);
    if (farmResult.status === "rejected") reportError(farmResult.reason);
    if (contactResult.status === "rejected") reportError(contactResult.reason);
  };
  useEffect(() => {
    if (loading) return;
    const linkedDealId = new URLSearchParams(window.location.search).get("deal");
    if (linkedDealId) void showDeal(linkedDealId).catch(reportError);
  }, [loading, client, reportError]);
  const closeDeal = () => {
    activeDealRequestRef.current++;
    dealFarmRequestRef.current++;
    activeDealIdRef.current = null;
    activeDealModeRef.current = "view";
    setActiveDeal(null);
    setActiveDealMode("view");
    const url = new URL(window.location.href);
    if (url.searchParams.has("deal")) {
      url.searchParams.delete("deal");
      window.history.replaceState(window.history.state, "", url);
    }
  };
  const shareDeal = async (id: string) => {
    try {
      await navigator.clipboard.writeText(crmDealLink(window.location.href, id));
      setError(""); setNotice("Link do negócio copiado.");
    } catch { setError("Não foi possível copiar o link deste negócio."); }
  };
  const openWhatsApp = async (record: CrmDealRecord) => {
    if (!record.deal.customerId) return;
    const destination = window.open("about:blank", "_blank");
    if (destination) destination.opener = null;
    try {
      const result = await client.listContacts({ customerId: record.deal.customerId, limit: 100 });
      const phone = result.items.find((contact) => contact.phoneE164)?.phoneE164;
      if (!phone) {
        destination?.close(); setError("");
        showDashboardToast({
          kind: "warning",
          title: "Este cliente não possui telefone comercial disponível.",
          message: "",
          persistent: true,
          action: { label: "Adicionar telefone", onClick: () => { void openCustomerPhoneForm(record.deal.customerId!); } },
        });
        return;
      }
      const consultant = teamByMembership.get(record.deal.ownerMembershipId)?.name?.trim() || "Consultor";
      const customer = record.customer?.displayName?.trim() || "cliente";
      const url = buildCrmDealWhatsAppLink(phone, consultant, customer, crmDealLink(window.location.href, record.deal.id));
      if (destination) destination.location.replace(url);
      else setError("O navegador bloqueou a abertura do WhatsApp. Permita novas janelas e tente novamente.");
    } catch (cause) { destination?.close(); reportError(cause); }
  };
  const currentRecords = tab === "finalizados" ? closedDeals : deals.items;
  const finishedScope = useMemo(() => tab === "finalizados"
    ? filterFinishedDeals(currentRecords, { outcome: finishedOutcomeFilter, closeFrom, closeTo, ownerMembershipId: ownerFilter })
    : currentRecords, [tab, currentRecords, finishedOutcomeFilter, closeFrom, closeTo, ownerFilter]);
  const visibleDeals = useMemo(() => finishedScope.filter((record) => (!customerFilter || record.deal.customerId === customerFilter)
    && matchesDealSearch(record, search, teamByMembership.get(record.deal.ownerMembershipId)?.name ?? "")), [finishedScope, customerFilter, search, teamByMembership]);
  const finishedSummaryScope = useMemo(() => tab === "finalizados"
    ? filterFinishedDeals(currentRecords, { outcome: "ALL", closeFrom, closeTo, ownerMembershipId: ownerFilter })
    : currentRecords, [tab, currentRecords, closeFrom, closeTo, ownerFilter]);
  const finishedSummaryDeals = useMemo(() => finishedSummaryScope.filter((record) => (!customerFilter || record.deal.customerId === customerFilter)
    && matchesDealSearch(record, search, teamByMembership.get(record.deal.ownerMembershipId)?.name ?? "")), [finishedSummaryScope, customerFilter, search, teamByMembership]);
  const hasFinishedFilters = Boolean(search.trim() || closeFrom || closeTo || (isOwner && ownerFilter) || priorityFilter || tagFilter || customerFilter || finishedOutcomeFilter !== "ALL");
  const clearFinishedFilters = () => {
    setSearch("");
    if (isOwner) setOwnerFilter("");
    setPriorityFilter(""); setTagFilter(""); setCustomerFilter(""); setCloseFrom(""); setCloseTo("");
    setFinishedOutcomeFilter("ALL");
    setClearFinishedFiltersVersion((version) => version + 1);
  };
  const visibleArchivedDeals = useMemo(() => archivedDeals.items.filter((record) => matchesDealSearch(record, search, teamByMembership.get(record.deal.ownerMembershipId)?.name ?? "")), [archivedDeals.items, search, teamByMembership]);
  const openDeals = useMemo(() => deals.items.filter((record) => record.deal.outcome === "OPEN" && !record.deal.archivedAt), [deals.items]);
  const openDealsByStage = useMemo(() => {
    const byStage = new Map<string, CrmDealRecord[]>();
    for (const record of visibleDeals) {
      if (record.deal.outcome !== "OPEN" || record.deal.archivedAt) continue;
      const records = byStage.get(record.deal.stageId) ?? [];
      records.push(record);
      byStage.set(record.deal.stageId, records);
    }
    return byStage;
  }, [visibleDeals]);
  const actionRefresh = async () => { dealDetailCacheRef.current.clear(); await loadDeals(true); if (activeDeal) await showDeal(activeDeal.deal.id); };
  const saveDealEdits = async (body: Row, tagIds: string[]) => {
    const current = activeDealRef.current;
    if (!current || savingDealLockRef.current || dealActionLockRef.current) return { ok: false, error: "Aguarde a operação atual terminar." };
    const id = current.deal.id;
    const savedOrganizationId = organizationId;
    const savedClient = client;
    const editableFields = ["title", "estimatedAmount", "customerId", "farmId", "priority", "probabilityOverride", "expectedCloseOn", "notes"];
    const changes = Object.fromEntries(Object.entries(body).filter(([key, value]) => editableFields.includes(key) && value !== current.deal[key]));
    savingDealLockRef.current = true; setSavingDeal(true); crmServerDebug("explicit-save-start", { dealId: id, expectedVersion: current.deal.version, changedFields: Object.keys(changes) }); setError(""); setNotice("");
    try {
      const result = await saveCrmDealEdit({
        record: current, changes, tagIds, tagIdsAtStart: (current.tags ?? []).map((tag) => tag.id), tags,
        patch: async (record, patch) => {
          crmServerDebug("patch-start", { dealId: id, expectedVersion: record.deal.version });
          const updated = await savedClient.patchDeal(id, { ...patch, expectedVersion: record.deal.version });
          crmServerDebug("patch-finished", { dealId: id, version: updated.deal.version });
          return mergeCrmDealPatch(record, updated);
        },
        setTags: async (dealId, payload) => {
          crmServerDebug("deal-tags-start", { dealId, expectedVersion: payload.expectedVersion });
          try {
            const updated = await savedClient.setDealTags(dealId, payload);
            crmServerDebug("deal-tags-finished", { dealId, version: updated.version });
            return updated;
          } catch (cause) {
            const latest = await savedClient.getDeal(dealId).catch(() => null);
            if (latest?.deal.id === dealId && latest.deal.organizationId === savedOrganizationId) {
              const latestTagIds = (latest.tags ?? []).map((tag) => tag.id).sort();
              const requestedTagIds = [...payload.tagIds].sort();
              if (JSON.stringify(latestTagIds) === JSON.stringify(requestedTagIds)) {
                crmServerDebug("deal-tags-reconciled", { dealId, version: latest.deal.version });
                return { id: dealId, version: latest.deal.version, tagIds: payload.tagIds };
              }
              if (latest.deal.version !== payload.expectedVersion) throw Object.assign(new Error("Os dados do negócio mudaram durante a associação das tags."), { status: 409, latestRecord: latest, cause });
            }
            throw cause;
          }
        },
      });
      if (organizationIdRef.current !== savedOrganizationId || clientRef.current !== savedClient || activeDealIdRef.current !== id) return { ok: false, error: "A organização ou oportunidade mudou durante o salvamento. Reabra o negócio e confira os dados." };
      const latest = activeDealRef.current?.deal.id === id ? activeDealRef.current : current;
      const committed = mergeCrmDealPatch(latest, result.record);
      const changedRemote = result.record !== current;
      if (changedRemote) {
        activeDealRef.current = committed;
        dealDetailCacheRef.current.set(id, committed);
        setDeals((previous) => ({ ...previous, items: previous.items.map((item) => item.deal.id === id ? mergeCrmDealPatch(item, committed) : item) }));
        setClosedDeals((previous) => previous.map((item) => item.deal.id === id ? mergeCrmDealPatch(item, committed) : item));
        setArchivedDeals((previous) => ({ ...previous, items: previous.items.map((item) => item.deal.id === id ? mergeCrmDealPatch(item, committed) : item) }));
        if (activeDealIdRef.current === id) setActiveDeal(committed);
      }
      if (!result.ok) {
        const message = result.fieldsSaved ? "Os campos do negócio foram salvos, mas as tags não. Revise as tags e salve novamente." : apiMessage(result.error);
        crmServerDebug("explicit-save-partial-or-failed", { dealId: id, fieldsSaved: result.fieldsSaved, tagsSaved: result.tagsSaved, status: (result.error as { status?: number } | undefined)?.status ?? null });
        if (changedRemote) void syncDealAfterEdit(id, savedOrganizationId, savedClient, current);
        return { ok: false, fieldsSaved: result.fieldsSaved, error: message };
      }
      if (changedRemote) {
        setNotice("Oportunidade atualizada.");
        void syncDealAfterEdit(id, savedOrganizationId, savedClient, current);
      }
      return { ok: true };
    } catch (cause) {
      crmServerDebug("explicit-save-failed", { dealId: id, status: (cause as { status?: number }).status ?? null });
      return { ok: false, error: apiMessage(cause) };
    } finally { savingDealLockRef.current = false; setSavingDeal(false); crmServerDebug("save-state-idle", { dealId: id }); }
  };

  const syncDealAfterEdit = async (id: string, savedOrganizationId: string, savedClient: typeof client, current: CrmDealRecord) => {
    const request = dealRequestRef.current;
    const key = filtersKeyRef.current;
    const query = { ...dealQuery };
    const sync = async () => {
      crmServerDebug("refresh-start", { dealId: id, scoped: !(search.trim() || customerFilter) });
      const results = await Promise.allSettled([
        search.trim() || customerFilter ? loadDeals() : Promise.all([
          savedClient.listDeals({ pipelineId: pipeline?.id ?? current.deal.pipelineId, outcome: "OPEN", limit: 100, ...query }),
          pipeline ? savedClient.pipelineMetrics(pipeline.id) : Promise.resolve(null),
        ]).then(([page, summary]) => {
          if (organizationIdRef.current !== savedOrganizationId || clientRef.current !== savedClient || request !== dealRequestRef.current || key !== filtersKeyRef.current) return;
          setDeals((previous) => ({ ...page, items: page.items.map((item) => {
            const known = previous.items.find((candidate) => candidate.deal.id === item.deal.id) ?? dealDetailCacheRef.current.get(item.deal.id);
            return known ? mergeCrmDealPatch(known, item) : item;
          }) }));
          if (summary) setPipelineMetrics(summary.items);
        }),
      ]);
      if (results.some((result) => result.status === "rejected") && organizationIdRef.current === savedOrganizationId && clientRef.current === savedClient) setError("Oportunidade salva, mas não foi possível sincronizar todos os dados. Use Atualizar dados para tentar novamente.");
      else setError((message) => message.startsWith("Oportunidade salva, mas") ? "" : message);
      crmServerDebug("refresh-finished", { dealId: id, failed: results.some((result) => result.status === "rejected") });
    };
    void sync();
    if (tab === "metricas") { setExecutiveReloadKey((value) => value + 1); void loadExecutiveMetrics(); }
    else if (tab === "metas" && CRM_UI_FEATURES.goals) void loadGoals();
  };
  const moveDeal = async (record: CrmDealRecord, stageId: string) => {
    const id = record.deal.id;
    if (record.deal.stageId === stageId || movingRef.current.has(id)) return;
    if (!isOwner && !isSeller) return;
    const target = stages.find((stage) => stage.id === stageId);
    if (!target) return;
    movingRef.current.add(id);
    setSavingDealId(id); setError(""); setNotice("");
    setDeals((current) => ({ ...current, items: current.items.map((item) => item.deal.id === id ? { ...item, deal: { ...item.deal, stageId }, stage: target } : item) }));
    try {
      const updated = await client.moveDeal(id, { toStageId: stageId, expectedVersion: record.deal.version });
      const refreshed = { ...updated, farm: updated.farm ?? record.farm, tags: updated.tags ?? record.tags };
      dealDetailCacheRef.current.set(id, refreshed);
      setDeals((current) => ({ ...current, items: current.items.map((item) => item.deal.id === id ? refreshed : item) }));
      if (pipeline) {
        try { const summary = await client.pipelineMetrics(pipeline.id); setPipelineMetrics(summary.items); }
        catch { /* the moved deal is confirmed; keep the last confirmed aggregate until refresh */ }
      }
      setNotice(`Etapa alterada para ${target.name}.`);
    } catch (cause) {
      setDeals((current) => ({ ...current, items: current.items.map((item) => item.deal.id === id ? record : item) }));
      const conflict = (cause as { status?: number }).status === 409;
      setNotice(conflict ? "O negócio mudou em outra sessão. O pipeline será atualizado; tente novamente." : "Não foi possível mover o negócio. A etapa anterior foi restaurada.");
      if ((cause as { status?: number }).status === 409) void loadDeals().catch(reportError);
    } finally { movingRef.current.delete(id); setSavingDealId((current) => current === id ? null : current); setDraggingId(null); setDropStageId(null); }
  };
  const exportDeals = async () => {
    if (!pipeline) return;
    setBusy(true); setError("");
    try {
      const rows: CrmDealRecord[] = [];
      let cursor: string | undefined;
      const seenCursors = new Set<string>();
      do {
        const page = await client.listDeals({ pipelineId: pipeline.id, outcome: "OPEN", limit: 100, ...dealQuery, ...(cursor ? { cursor } : {}) });
        rows.push(...page.items.filter((record) => (!customerFilter || record.deal.customerId === customerFilter) && matchesDealSearch(record, search, teamByMembership.get(record.deal.ownerMembershipId)?.name ?? ""))); cursor = page.nextCursor ?? undefined;
        if (cursor) { if (seenCursors.has(cursor)) throw new Error("A paginação da exportação se repetiu. Tente novamente."); seenCursors.add(cursor); }
      } while (cursor);
      const csv = ["Oportunidade;Cliente;Fazenda;Etapa;Valor estimado (BRL);Responsável;Prioridade;Previsão de fechamento", ...rows.map((record) => [record.deal.title, record.customer?.displayName ?? "", record.farm?.name ?? "", record.stage.name, record.deal.estimatedAmount ?? "", teamByMembership.get(record.deal.ownerMembershipId)?.name ?? "", record.deal.priority, record.deal.expectedCloseOn ?? ""].map((value) => `"${String(value).replaceAll('"', '""')}"`).join(";"))].join("\r\n");
      const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
      const anchor = document.createElement("a"); anchor.href = url; anchor.download = "crm-oportunidades.csv"; anchor.click(); URL.revokeObjectURL(url);
      setNotice(`${rows.length} oportunidades exportadas.`);
    } catch (cause) { reportError(cause); }
    finally { setBusy(false); }
  };

  const allCustomerFarms = (id: string) => loadAllCrmPages((cursor) => client.listFarms(id, { limit: 100, ...(cursor ? { cursor } : {}) }));
  const allCustomerContacts = (id: string) => loadAllCrmPages((cursor) => client.listContacts({ customerId: id, limit: 100, ...(cursor ? { cursor } : {}) }));
  const refreshCustomerLifecycle = async (change: "assigned" | "archived" | "restored") => {
    dealDetailCacheRef.current.clear();
    await Promise.all([loadCustomers(), loadDeals(true)]);
    if (change === "archived" && customerArchivedFilter === "active") {
      setSelectedCustomer(null); setSelectedCustomerRecord(null); setFarms([]); setContacts([]);
    } else if (selectedCustomer) await showCustomerDetails(selectedCustomer);
  };
  const showCustomerDetails = async (id: string): Promise<CrmCustomer | null> => {
    const request = ++selectedCustomerRequestRef.current;
    const alreadyLoaded = selectedCustomer === id && selectedCustomerDetailsId === id && selectedCustomerRecord?.id === id;
    setSelectedCustomer(id);
    if (!alreadyLoaded) { setSelectedCustomerRecord(customers.items.find((customer) => customer.id === id) ?? null); setSelectedCustomerDetailsId(null); }
    setFarms([]); setContacts([]);
    try {
      const [record, nextFarms, nextContacts] = await Promise.all([client.getCustomer(id), allCustomerFarms(id), allCustomerContacts(id)]);
      if (request !== selectedCustomerRequestRef.current) return null;
      setSelectedCustomerRecord(record); setSelectedCustomerDetailsId(id); setFarms(nextFarms); setContacts(nextContacts);
      return record;
    } catch (cause) { if (request === selectedCustomerRequestRef.current) reportError(cause); return null; }
  };
  const openCustomerPhoneForm = async (customerId: string) => {
    setTab("clientes"); setCustomerArchivedFilter("active"); setSearch(""); setError("");
    const requestId = ++addCustomerPhoneRequestRef.current;
    setAddCustomerPhoneRequest({ customerId, requestId });
    await showCustomerDetails(customerId);
  };
  const openCustomerComposer = () => { customerCreateKeysRef.current.clear(); setComposer("customer"); };
  const updateTagReferences = (tagId: string, replacement: CrmTag | null) => {
    const updateRecord = (record: CrmDealRecord): CrmDealRecord => record.tags === undefined ? record : {
      ...record,
      tags: replacement
        ? record.tags.map((tag) => tag.id === tagId ? replacement : tag)
        : record.tags.filter((tag) => tag.id !== tagId),
    };
    for (const [id, record] of dealDetailCacheRef.current) dealDetailCacheRef.current.set(id, updateRecord(record));
    setDeals((page) => ({ ...page, items: page.items.map(updateRecord) }));
    setClosedDeals((items) => items.map(updateRecord));
    setArchivedDeals((page) => ({ ...page, items: page.items.map(updateRecord) }));
    if (activeDealRef.current?.deal.id) {
      const updated = updateRecord(activeDealRef.current);
      activeDealRef.current = updated;
      setActiveDeal(updated);
    }
  };

  const createTag = async (name: string, color: string | null = null, emoji: string | null = null) => {
    const normalized = name.trim().replace(/\s+/g, " ").toLocaleLowerCase("pt-BR");
    if (!normalized || !canManagePipelineConfiguration) throw new Error("Seu perfil não pode criar tags nesta organização.");
    let key = tagCreateKeysRef.current.get(normalized);
    if (!key) { key = globalThis.crypto.randomUUID(); tagCreateKeysRef.current.set(normalized, key); }
    let created: CrmTag;
    try {
      const response = await client.createTag({ name: name.trim().replace(/\s+/g, " "), color, emoji }, key);
      created = { ...response, organizationId: response.organizationId ?? organizationId };
    } catch (cause) {
      if ((cause as { status?: number }).status === 409) {
        const current = await client.listTags();
        const existing = current.items.find((tag) => tag.name.trim().replace(/\s+/g, " ").toLocaleLowerCase("pt-BR") === normalized);
        if (existing) created = existing;
        else throw cause;
      } else throw cause;
    }
    tagCreateKeysRef.current.delete(normalized);
    if (created.organizationId !== organizationId) throw new Error("A tag retornada não pertence à organização selecionada.");
    setTags((current) => [created, ...current.filter((item) => item.id !== created.id)]);
    return created;
  };

  if (!crmViewAccess(session)) return <Banner>O CRM exige sessão FULL, organização selecionada, membership ativa e benefício intelligentCrm habilitado.</Banner>;

  const pipelineActive = tab === "pipeline" || tab === "finalizados";
  const panelActive = tab === "metricas";
  const modalOpen = Boolean(activeDeal || composer || stageConfigOpen);
  const crmToolbar = <CRMServerToolbar client={client} search={search} onSearch={setSearch} viewMode={viewMode} onViewMode={setViewMode} isOwner={isOwner} isSeller={isSeller} membershipId={membershipId} team={team} tags={tags} ownerFilter={ownerFilter} onOwnerFilter={setOwnerFilter} priorityFilter={priorityFilter} onPriorityFilter={setPriorityFilter} tagFilter={tagFilter} onTagFilter={setTagFilter} customerFilter={customerFilter} onCustomerFilter={setCustomerFilter} closeFrom={closeFrom} closeTo={closeTo} onDates={(from, to) => { setCloseFrom(from); setCloseTo(to); }} onTags={() => setComposer("tag")} onColumns={() => setStageConfigOpen(true)} onExport={() => void exportDeals()} onImport={() => setImportOpen(true)} onNewDeal={() => setComposer("deal")} busy={busy} resultCount={visibleDeals.length} hasMore={tab === "pipeline" ? Boolean(deals.nextCursor) : false} finishedView={tab === "finalizados"} clearFiltersVersion={clearFinishedFiltersVersion} />;

  const containedKanban = tab === "pipeline" && viewMode === "kanban";
  return <div className={containedKanban ? "flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-hidden text-slate-800" : "space-y-5 pb-8 text-slate-800"}>
            <div className={`space-y-2 ${containedKanban ? "shrink-0" : ""}`}>
      <nav className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white px-3 pt-1.5" aria-label="Seções principais do CRM">
        <button type="button" aria-current={pipelineActive ? "page" : undefined} onClick={() => { setTab("pipeline"); setError(""); }} className={`-mb-px flex min-h-14 flex-1 items-center justify-center gap-2 border-b-[3px] px-3 py-3 text-lg font-bold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#00a83e] sm:gap-2.5 ${pipelineActive ? "border-[#00a83e] bg-emerald-50/70 text-emerald-800" : "border-transparent text-slate-600 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"}`}><BriefcaseBusiness size={19} aria-hidden="true" />Pipeline</button>
        <button type="button" aria-current={panelActive ? "page" : undefined} onClick={() => { setTab("metricas"); setError(""); }} className={`-mb-px flex min-h-14 flex-1 items-center justify-center gap-2 border-b-[3px] px-3 py-3 text-lg font-bold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#00a83e] sm:gap-2.5 ${panelActive ? "border-[#00a83e] bg-emerald-50/70 text-emerald-800" : "border-transparent text-slate-600 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"}`}><BarChart3 size={19} aria-hidden="true" />Painel</button>
      </nav>
      <div className="flex flex-wrap items-center gap-1 rounded-2xl border border-slate-200 bg-white p-2">
        <button type="button" aria-label="Gerenciar clientes" className={secondary + " hidden sm:inline-flex"} onClick={() => setTab("clientes")}><Users size={14} /><span className="hidden md:inline">Gerenciar clientes</span></button>
        <button type="button" aria-label="Negócios finalizados" className={secondary + " hidden sm:inline-flex"} onClick={() => setTab("finalizados")}><Check size={14} /><span className="hidden md:inline">Negócios finalizados</span></button>
        <button type="button" className={secondary + " hidden sm:inline-flex"} aria-label="Atualizar CRM" onClick={() => void reload()}><RotateCcw size={14} /><span className="hidden md:inline">Atualizar</span></button>
        <div className="relative sm:hidden" ref={moreMenuRef}>
          <button type="button" aria-label="Mais opções do CRM" aria-haspopup="menu" aria-expanded={moreMenuOpen} className={secondary} onClick={() => setMoreMenuOpen((open) => !open)}><MoreHorizontal size={16} /></button>
          {moreMenuOpen && <div role="menu" aria-label="Outras áreas comerciais" className="absolute left-0 top-full z-40 mt-1 w-56 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg">{([{ id: "finalizados", label: "Negócios finalizados", icon: <Check size={14} /> }, { id: "clientes", label: "Gerenciar clientes", icon: <Users size={14} /> }, { id: "refresh", label: "Atualizar", icon: <RotateCcw size={14} /> }] as const).map((item) => <button key={item.id} type="button" role="menuitem" className="flex min-h-9 w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-emerald-50 hover:text-emerald-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#00a83e]" onClick={() => { if (item.id === "refresh") void reload(); else setTab(item.id); setError(""); setMoreMenuOpen(false); }}>{item.icon}{item.label}</button>)}</div>}
        </div>
      </div>
    </div>
    {error && (modalOpen ? <div role="alert" className="fixed right-4 top-4 z-[var(--layer-popover)] max-w-[min(28rem,calc(100vw-2rem))] rounded-xl border border-rose-200 bg-white p-4 text-sm text-rose-800 shadow-xl">{error} <button className="ml-2 font-semibold underline" onClick={() => void reload()}>Atualizar dados</button></div> : (tab !== "finalizados" || error !== finishedLoadError) && <Banner error>{error} <button className="ml-2 underline" onClick={() => void reload()}>Atualizar dados</button></Banner>)}
    {loading ? <CrmSkeleton /> : <>
      {tab === "pipeline" && <div className={containedKanban ? "shrink-0" : ""}>{crmToolbar}</div>}
      {tab === "pipeline" && viewMode === "kanban" && !filterLoading && <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 px-1 text-xs text-slate-500"><div className="flex items-center gap-1.5"><span className="hidden text-[11px] text-slate-400 sm:inline">Arraste os cards para mover entre as fases</span><button type="button" aria-label="Rolar quadro para a esquerda" className={secondary + " !min-h-8 !px-2"} onClick={() => scrollBoard(-1)}><ChevronLeft size={15} /></button><button type="button" aria-label="Rolar quadro para a direita" className={secondary + " !min-h-8 !px-2"} onClick={() => scrollBoard(1)}><ChevronRight size={15} /></button></div></div>}{tab === "pipeline" && (filterLoading ? <CrmResultsSkeleton viewMode={viewMode} stages={stages} /> : <>{viewMode === "kanban" && <div ref={boardScrollRef} aria-label="Quadro de oportunidades" onPointerDown={beginBoardPan} onPointerMove={moveBoardPan} onPointerUp={endBoardPan} onPointerCancel={endBoardPan} onLostPointerCapture={endBoardPan} className={`flex max-h-[calc(100dvh-14rem)] min-h-[min(52vh,38rem)] min-w-0 flex-1 items-start gap-3 overflow-auto overscroll-contain pb-3 touch-pan-y crm-kanban-scrollbar ${isBoardPanning ? "cursor-grabbing select-none" : "cursor-grab"}`}>{stages.map((stage) => { const metric = pipelineMetricsByStage.get(stage.id); const count = Number(metric?.count); const summary = metric && Number.isFinite(count) ? { count, estimatedAmount: metric.estimatedAmount == null ? null : String(metric.estimatedAmount) } : null; return <CRMServerStageColumn key={stage.id} stage={stage} records={openDealsByStage.get(stage.id) ?? []} stages={stages} team={team} summary={summary} busy={busy} savingId={savingDealId} canMove={() => isOwner || isSeller} onMove={(record, to) => void moveDeal(record, to)} onOpen={(record) => void showDeal(record.deal.id).catch(reportError)} onShare={(record) => void shareDeal(record.deal.id)} onWhatsApp={(record) => void openWhatsApp(record)} draggingId={draggingId} dropTarget={dropStageId === stage.id} onDragStart={(record) => setDraggingId(record.deal.id)} onDragEnd={() => { setDraggingId(null); setDropStageId(null); }} onDragOver={setDropStageId} onDrop={(stageId) => { const record = deals.items.find((item) => item.deal.id === draggingId); setDraggingId(null); setDropStageId(null); if (record) void moveDeal(record, stageId); }} />; })}</div>}{viewMode === "lista" && <CRMServerListView records={visibleDeals} stages={stages} team={team} membershipId={membershipId} isOwner={isOwner} busy={busy} onOpen={(record) => void showDeal(record.deal.id).catch(reportError)} onEdit={(record) => void showDeal(record.deal.id, "edit").catch(reportError)} onMove={(record, stageId) => void moveDeal(record, stageId)} onShare={(record) => void shareDeal(record.deal.id)} onWhatsApp={(record) => void openWhatsApp(record)} />}{viewMode === "gantt" && <CRMServerGanttView records={visibleDeals} onOpen={(record) => void showDeal(record.deal.id).catch(reportError)} />}{deals.nextCursor && <button className={secondary} onClick={() => void loadMoreDeals()}>Carregar mais negócios</button>}</>)}
      {tab === "finalizados" && <>
        <CRMFinishedDealsView records={visibleDeals} summaryRecords={finishedSummaryDeals} filters={crmToolbar} team={team} outcomeFilter={finishedOutcomeFilter} onOutcomeFilter={setFinishedOutcomeFilter} onOpen={(record) => void showDeal(record.deal.id).catch(reportError)} loading={filterLoading} error={finishedLoadError} onRetry={() => void reload()} hasFinishedDeals={closedDeals.length > 0} hasActiveFilters={hasFinishedFilters} onClearFilters={clearFinishedFilters} />
{(isOwner || isSeller) && <section className="rounded-2xl border border-slate-200 bg-slate-50 p-4"><h2 className="mb-2 font-bold">Oportunidades arquivadas</h2>{visibleArchivedDeals.map((record) => <p key={record.deal.id} className="flex flex-wrap items-center justify-between gap-2 border-t py-2 text-sm"><span>{record.deal.title} <span className="text-xs text-slate-500">· {record.deal.outcome === "OPEN" ? "Em aberto" : record.deal.outcome === "WON" ? "Ganho" : "Perdido"}</span></span><button disabled={busy || !record.deal.archivedAt} className={secondary} onClick={() => void mutate(() => client.restoreDeal(record.deal.id, record.deal.version), async () => { dealDetailCacheRef.current.clear(); await loadDeals(true); setNotice("Oportunidade restaurada com sucesso."); })}>Restaurar</button></p>)}{visibleArchivedDeals.length === 0 && <p className="py-3 text-sm text-slate-500">Nenhuma oportunidade arquivada.</p>}{archivedDeals.nextCursor && <button className={secondary} onClick={() => void loadMoreArchived()}>Carregar mais arquivadas</button>}</section>}
      </>}
        {tab === "clientes" && <div className="space-y-3"><div className="flex flex-col gap-2 sm:flex-row sm:items-end"><label className="relative block min-w-0 max-w-xl flex-1"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input aria-label="Buscar clientes" className={input + " pl-9"} value={search} onChange={(e) => { customerListRequestRef.current++; setSearch(e.target.value); }} placeholder="Buscar clientes comerciais" /></label><label className="text-xs font-semibold text-slate-500">Status do cliente<select aria-label="Status dos clientes" className={input + " mt-1 min-w-40"} value={customerArchivedFilter} onChange={(e) => { const value = e.target.value === "archived" ? "archived" : "active"; customerListRequestRef.current++; setCustomers({ items: [], nextCursor: null }); setSelectedCustomer(null); setSelectedCustomerRecord(null); setSelectedCustomerDetailsId(null); setCustomerArchivedFilter(value); }}><option value="active">Ativos</option><option value="archived">Arquivados</option></select></label>{canManageCustomerRecords && customerArchivedFilter === "active" && <button className={primary} onClick={openCustomerComposer}><Plus size={16} />Novo cliente</button>}</div><CustomersEditable client={client} page={customers} isOwner={isOwner} canManageCustomerRecords={canManageCustomerRecords} archivedView={customerArchivedFilter === "archived"} membershipId={membershipId} team={team} teamLoading={teamLoading} teamError={teamError ? "Não foi possível carregar os responsáveis." : ""} isBusy={busy} selected={selectedCustomer} selectedRecord={selectedCustomerRecord} customerDetailsLoaded={selectedCustomerDetailsId === selectedCustomer} contactRequest={addCustomerPhoneRequest} farms={farms} contacts={contacts} onBack={() => { setSelectedCustomer(null); setSelectedCustomerRecord(null); setSelectedCustomerDetailsId(null); }} onLifecycleChanged={refreshCustomerLifecycle} onShow={showCustomerDetails} onFarm={(id, body) => mutate(() => client.createFarm(id, body), async () => { setFarms(await allCustomerFarms(id)); }).then((saved) => { if (saved) setNotice("Fazenda salva com sucesso."); return saved; })} onContact={(id, body) => mutate(() => client.createContact(id, body), async () => { setContacts(await allCustomerContacts(id)); }).then((saved) => { if (saved) setNotice("Contato salvo com sucesso."); return saved; })} onCreate={openCustomerComposer} onPatchCustomer={(id, body) => mutate(async () => { const saved = await client.patchCustomer(id, body); if (selectedCustomer === id) setSelectedCustomerRecord(saved); setSelectedCustomerDetailsId(id); return saved; }, async () => { dealDetailCacheRef.current.clear(); await Promise.all([loadCustomers(), loadDeals()]); setNotice("Cliente atualizado com sucesso."); })} onPatchFarm={(id, body) => mutate(() => client.patchFarm(id, body), async () => { if (selectedCustomer) { setFarms(await allCustomerFarms(selectedCustomer)); } }).then((saved) => { if (saved) setNotice("Fazenda atualizada com sucesso."); return saved; })} onPatchContact={(id, body) => mutate(() => client.patchContact(id, body), async () => { if (selectedCustomer) { setContacts(await allCustomerContacts(selectedCustomer)); } }).then((saved) => { if (saved) setNotice("Contato atualizado com sucesso."); return saved; })} /></div>}
      {CRM_UI_FEATURES.activities && tab === "atividades" && <section className="space-y-3"><div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"><h2 className="text-lg font-bold">Atividades comerciais</h2><button className={primary} onClick={() => setComposer("activity")}><Plus size={16} />Nova atividade</button></div><div className="grid gap-2 sm:grid-cols-3">{isOwner && <select className={input} value={ownerFilter} onChange={(e) => setOwnerFilter(e.target.value)}><option value="">Todos os responsáveis</option>{team.map((m) => <option key={m.membershipId} value={m.membershipId}>{m.name}</option>)}</select>}<select className={input} value={activityStatus} onChange={(e) => setActivityStatus(e.target.value)}><option value="">Todos os estados</option><option value="OPEN">Agendadas</option><option value="DONE">Concluídas</option><option value="CANCELED">Canceladas</option></select><select className={input} value={activityDue} onChange={(e) => setActivityDue(e.target.value)}><option value="">Qualquer vencimento</option><option value="TODAY">Hoje</option><option value="OVERDUE">Atrasadas</option></select></div>{activities.items.map((a) => <ActivityRow key={a.id} activity={a} team={team} isOwner={isOwner} canComplete={isOwner || a.ownerMembershipId === membershipId} busy={busy} onComplete={() => void mutate(() => client.completeActivity(a.id, a.version), loadActivities)} onReassign={(id) => void mutate(() => client.reassignActivity(a.id, id, a.version), loadActivities)} />)}{activities.items.length === 0 && <Banner>Nenhuma atividade encontrada.</Banner>}{activities.nextCursor && <button className={secondary} onClick={() => void loadMoreActivities()}>Carregar mais atividades</button>}</section>}
      {tab === "clientes" && customers.nextCursor && <button className={secondary} onClick={() => void loadMoreCustomers()}>Carregar mais clientes</button>}
      {CRM_UI_FEATURES.goals && tab === "metas" && <section className="space-y-3"><div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"><h2 className="text-lg font-bold">Metas comerciais</h2>{isOwner && <button className={primary} onClick={() => setComposer("goal")}><Plus size={16} />Definir meta</button>}</div><CommercialPanel tab={tab} goals={goals} performance={performance} metrics={metrics} pipelineMetrics={pipelineMetrics} people={salespeople} team={team} period={period} setPeriod={setPeriod} /></section>}
      {tab === "metricas" && <CRMExecutivePanel metrics={metrics} stages={pipelineMetrics} people={salespeople} records={executiveRecords} team={team} loading={executiveLoading} workloadError={executiveError} period={period} onPeriod={setPeriod} />}
    </>}
    {stageConfigOpen && pipeline && <CRMPortal><StageConfiguration pipeline={pipeline} stages={stageCatalog} summaries={pipelineMetrics} busy={busy} close={() => setStageConfigOpen(false)} onCreate={(body) => mutate(() => client.createStage(pipeline.id, body), refreshPipelineConfiguration)} onUpdate={(id, body) => mutate(() => client.updateStage(id, body), refreshPipelineConfiguration)} onReorder={(items) => mutate(() => client.reorderStages(pipeline.id, { stages: items }), refreshPipelineConfiguration)} onDeactivate={(id, body) => mutate(() => client.deactivateStage(id, body), () => loadDeals(true))} /></CRMPortal>}
      {activeDeal && <CRMServerDealDetailModal
      record={activeDeal} mode={activeDealMode} onModeChange={changeActiveDealMode} client={client}
      onCustomerCreated={(customer) => setCustomers((old) => ({ ...old, items: [customer, ...old.items.filter((item) => item.id !== customer.id)] }))}
      onFarmCreated={(farm) => setDealFarms((old) => [farm, ...old.filter((item) => item.id !== farm.id)])}
      stages={stages} customers={customers.items} farms={dealFarms} contacts={dealContacts} tags={tags} team={team}
       isOwner={isOwner} membershipId={membershipId} canManageTags={canManagePipelineConfiguration} canManageCustomerRecords={canManageCustomerRecords} canEdit={isOwner || activeDeal.deal.ownerMembershipId === membershipId} onCreateTag={createTag}
      busy={dealAction !== null} saving={savingDeal} close={closeDeal}
      onCustomerChange={(customerId) => {
        const request = ++dealFarmRequestRef.current;
        if (!customerId) { setDealFarms([]); return; }
        void loadAllCrmPages((cursor) => client.listFarms(customerId, { limit: 100, ...(cursor ? { cursor } : {}) }))
          .then((items) => { if (request === dealFarmRequestRef.current) setDealFarms((old) => [...old.filter((farm) => farm.customerId === customerId && !items.some((item) => item.id === farm.id)), ...items.filter((item) => item.customerId === customerId)]); })
          .catch(reportError);
      }}
      onOpenCustomer={(id) => { const name = activeDeal.customer?.displayName; closeDeal(); setTab("clientes"); setSelectedCustomer(id); if (name) setSearch(name); void showCustomerDetails(id); }}
      onShare={() => void shareDeal(activeDeal.deal.id)}
      onSave={saveDealEdits}
      onMove={(stageId) => mutateDealAction("move", () => client.moveDeal(activeDeal.deal.id, { toStageId: stageId, expectedVersion: activeDeal.deal.version }), actionRefresh)}
      onTransfer={(newOwnerMembershipId) => mutateDealAction("transfer", () => client.transferDeal(activeDeal.deal.id, { newOwnerMembershipId, expectedVersion: activeDeal.deal.version }), actionRefresh)}
      onCloseDeal={(body) => mutateDealAction("close", () => client.closeDeal(activeDeal.deal.id, { ...body, expectedVersion: activeDeal.deal.version }), actionRefresh)}
      onReopen={(body) => void mutateDealAction("reopen", () => client.reopenLost(activeDeal.deal.id, { ...body, expectedVersion: activeDeal.deal.version }), actionRefresh)}
      onCorrect={(body) => void mutateDealAction("correct", () => client.correctWon(activeDeal.deal.id, { ...body, expectedVersion: activeDeal.deal.version }), actionRefresh)}
      onArchive={() => { if (!window.confirm("Arquivar oportunidade?\n\nA oportunidade será retirada do funil ativo. Seu histórico será preservado e ela poderá ser restaurada posteriormente.")) return; const old = activeDeal; void mutateDealAction("archive", () => client.archiveDeal(old.deal.id, old.deal.version), async () => { activeDealRequestRef.current++; dealFarmRequestRef.current++; activeDealIdRef.current = null; activeDealModeRef.current = "view"; setActiveDealMode("view"); setActiveDeal(null); dealDetailCacheRef.current.delete(old.deal.id); await loadDeals(true); setNotice("Oportunidade arquivada com sucesso."); }); }}
      />}
    {composer === "deal" && pipeline && <CRMNewDealServerModal client={client} pipelineId={pipeline.id} stages={stages} membershipId={membershipId} isOwner={isOwner} canManageTags={canManagePipelineConfiguration} canManageCustomerRecords={canManageCustomerRecords} team={team} tags={tags} onTagCreated={createTag} onClose={() => setComposer(null)} onCustomerCreated={(customer) => setCustomers((old) => ({ ...old, items: [customer, ...old.items.filter((item) => item.id !== customer.id)] }))} onCreated={(record) => {
      if (record.deal.organizationId !== organizationId) return;
      const matchesCurrentFilters = (!ownerFilter || record.deal.ownerMembershipId === ownerFilter)
        && (!priorityFilter || record.deal.priority === priorityFilter)
        && (!tagFilter || record.tags?.some((tag) => tag.id === tagFilter))
        && (!customerFilter || record.deal.customerId === customerFilter)
        && (!closeFrom || Boolean(record.deal.expectedCloseOn && record.deal.expectedCloseOn >= closeFrom))
        && (!closeTo || Boolean(record.deal.expectedCloseOn && record.deal.expectedCloseOn <= closeTo))
        && matchesDealSearch(record, search, teamByMembership.get(record.deal.ownerMembershipId)?.name ?? "");
      if (matchesCurrentFilters) setDeals((previous) => ({ ...previous, items: [record, ...previous.items.filter((item) => item.deal.id !== record.deal.id)].slice(0, 100) }));
      dealDetailCacheRef.current.set(record.deal.id, record);
      setNotice("Negócio criado. Sincronizando pipeline e indicadores…");
      void loadDeals(true).then(() => setNotice("Negócio criado." )).catch(() => setError("Negócio criado, mas não foi possível sincronizar todos os dados. Use Atualizar dados para tentar novamente."));
    }} />}
    {(composer && composer !== "deal" || importOpen) && <CRMPortal>
      {composer && composer !== "deal" && <Composer title={{ customer: "Novo cliente", activity: "Nova atividade", goal: "Definir meta", tag: "Gerenciar tags" }[composer]} description={composer === "tag" ? "Organize os marcadores dos seus negócios" : undefined} close={() => setComposer(null)}>
      {composer === "customer" && <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); const d = new FormData(e.currentTarget); const displayName = String(d.get("displayName") || "").trim().replace(/\s+/g, " "); const customerKey = normalizeCrmCustomerName(displayName); void mutate(async () => { let idempotencyKey = customerCreateKeysRef.current.get(customerKey); if (!idempotencyKey) { const candidates = await loadAllCrmPages((cursor) => client.listCustomers({ limit: 100, q: displayName, ...(cursor ? { cursor } : {}) })); if (findExactCrmCustomerNames(displayName, candidates).length && !window.confirm(`Já existe cliente chamado “${displayName}”. Deseja cadastrar outro cliente homônimo?`)) throw new Error("Cadastro cancelado. Pesquise e selecione o cliente existente."); idempotencyKey = globalThis.crypto.randomUUID(); customerCreateKeysRef.current.set(customerKey, idempotencyKey); } const created = await client.createCustomer({ displayName, personKind: String(d.get("personKind") || "") || null }, idempotencyKey); setCustomers((old) => ({ ...old, items: [created, ...old.items.filter((item) => item.id !== created.id)] })); setSearch(""); return created; }, async () => { customerCreateKeysRef.current.clear(); setComposer(null); setNotice("Cliente cadastrado com sucesso."); }); }}><input name="displayName" required maxLength={240} className={input} placeholder="Cliente/produtor" /><select name="personKind" className={input}><option value="">Tipo não informado</option><option value="PERSON">Pessoa</option><option value="COMPANY">Empresa</option></select><button className={primary} disabled={busy}>Cadastrar</button></form>}
      {composer === "activity" && <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); const d = new FormData(e.currentTarget); const ownerMembershipId = isOwner ? String(d.get("ownerMembershipId") || membershipId) : membershipId; const dueAt = new Date(String(d.get("dueAt"))).toISOString(); void mutate(() => client.createActivity({ dealId: String(d.get("dealId")), ownerMembershipId, type: String(d.get("type")), dueAt, description: String(d.get("description") || "").trim() }), async () => { setComposer(null); await loadActivities(); }); }}><select name="dealId" required className={input}>{openDeals.map((r) => <option key={r.deal.id} value={r.deal.id}>{r.deal.title}</option>)}</select><select name="type" className={input}><option value="FOLLOW_UP">Follow-up</option><option value="CALL">Ligação</option><option value="MEETING">Reunião</option><option value="VISIT">Visita</option><option value="TASK">Tarefa</option></select><input name="dueAt" type="datetime-local" required className={input} />{isOwner && <select name="ownerMembershipId" className={input}>{team.map((m) => <option key={m.membershipId} value={m.membershipId}>{m.name}</option>)}</select>}<input name="description" required maxLength={500} className={input} placeholder="Descrição" /><button className={primary} disabled={busy || openDeals.length === 0}>Agendar</button></form>}
      {composer === "goal" && <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); const d = new FormData(e.currentTarget); const ownerMembershipId = String(d.get("ownerMembershipId")); const periodStart = String(d.get("periodStart")); const periodEnd = String(d.get("periodEnd")); const targetValue = String(d.get("targetValue") || "").trim(); const current = goals.find((g) => g.ownerMembershipId === ownerMembershipId && g.periodStart === periodStart && g.periodEnd === periodEnd); void mutate(() => client.putGoal({ ownerMembershipId, periodStart, periodEnd, targetValue, ...(current ? { expectedVersion: current.version } : {}) }), async () => { setComposer(null); await loadGoals(); }); }}><select name="ownerMembershipId" className={input}>{team.map((m) => <option key={m.membershipId} value={m.membershipId}>{m.name}</option>)}</select><label className="text-xs text-slate-500">Início inclusivo<input name="periodStart" type="date" required defaultValue={period.from} className={input} /></label><label className="text-xs text-slate-500">Fim exclusivo<input name="periodEnd" type="date" required defaultValue={period.to} className={input} /></label><input name="targetValue" required inputMode="decimal" pattern="(?:0|[1-9][0-9]{0,14})(?:\.[0-9]{1,4})?" className={input} placeholder="Meta em BRL (decimal)" /><button className={primary} disabled={busy}>Salvar meta</button></form>}
    {composer === "tag" && <CRMTagManager tags={tags} canManage={canManagePipelineConfiguration} busy={busy} showHeader={false} onCreate={async (name, color, emoji) => { const saved = await mutate(() => createTag(name, color, emoji), async () => {}); if (saved) setNotice("Tag criada com sucesso."); return saved; }} onUpdate={async (tag, name, color, emoji) => { const saved = await mutate(async () => { const response = await client.patchTag(tag.id, { expectedUpdatedAt: tag.updatedAt, name, color, emoji }); if (response.organizationId && response.organizationId !== organizationId) throw new Error("A tag retornada não pertence à organização selecionada."); const updated = { ...response, organizationId: response.organizationId ?? organizationId }; setTags((current) => current.map((item) => item.id === tag.id ? updated : item)); updateTagReferences(tag.id, updated); }, async () => {}); if (saved) setNotice("Tag atualizada."); return saved; }} onArchive={(tag) => { if (!window.confirm(`Arquivar tag “${tag.name}”?`)) return; void mutate(async () => { await client.archiveTag(tag.id, tag.updatedAt); setTags((current) => current.filter((item) => item.id !== tag.id)); updateTagReferences(tag.id, null); if (tagFilter === tag.id) setTagFilter(""); }, async () => { setNotice("Tag arquivada."); }); }} />}
      </Composer>}
      {importOpen && <CRMImportExportModal key={organizationId} mode="server" isOpen onClose={() => setImportOpen(false)} client={importClient} onImportSuccess={() => {
        const selectedOrganization = organizationId;
        const selectedClient = client;
        if (organizationIdRef.current !== selectedOrganization || clientRef.current !== selectedClient) return;
        dealDetailCacheRef.current.clear();
        const selectedCustomerAtImport = selectedCustomer;
        const selectedCustomerRequest = ++selectedCustomerRequestRef.current;
        const refreshCustomerDetails = selectedCustomerAtImport
          ? Promise.all([allCustomerFarms(selectedCustomerAtImport), allCustomerContacts(selectedCustomerAtImport)]).then(([nextFarms, nextContacts]) => {
            if (organizationIdRef.current === selectedOrganization && clientRef.current === selectedClient && selectedCustomerRequestRef.current === selectedCustomerRequest) {
              setFarms(nextFarms); setContacts(nextContacts);
            }
          })
          : Promise.resolve();
        void Promise.allSettled([
          loadDeals(true), loadCustomers(), loadActivities(), refreshCustomerDetails,
          ...(activeDeal ? [showDeal(activeDeal.deal.id)] : []),
        ]).then((refreshes) => {
          if (organizationIdRef.current !== selectedOrganization || clientRef.current !== selectedClient) return;
          setNotice(refreshes.every((item) => item.status === "fulfilled")
            ? "Importação concluída e dados do CRM atualizados."
            : "Importação confirmada; algumas listagens não atualizaram. Use Atualizar dados para tentar novamente.");
        });
      }} />}
    </CRMPortal>}
  </div>;
}

function CircleIcon() { return <span className="inline-block h-4 w-4 rounded-full border-2 border-current" />; }

export function StageConfiguration({ pipeline, stages, summaries, busy, close, onCreate, onUpdate, onReorder, onDeactivate }: {
  pipeline: CrmPipeline; stages: CrmStage[]; summaries: Row[]; busy: boolean; close: () => void;
  onCreate: (body: Row) => Promise<boolean>; onUpdate: (id: string, body: Row) => Promise<boolean>;
  onReorder: (items: Array<{ id: string; expectedVersion: number }>) => Promise<boolean>;
  onDeactivate: (id: string, body: { replacementStageId: string; expectedVersion: number }) => Promise<boolean>;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogBehavior(dialogRef, close);
  const reduceMotion = useReducedMotion();
  const [newStageColor, setNewStageColor] = useState<string>(CRM_COLOR_PALETTE[0][1]);
  const [deactivatingStageId, setDeactivatingStageId] = useState<string | null>(null);
  const [replacementStageId, setReplacementStageId] = useState("");
  const active = [...stages].filter((stage) => stage.isActive).sort((a, b) => a.sortOrder - b.sortOrder);
  const inactive = stages.filter((stage) => !stage.isActive);
  const deactivatingStage = active.find((stage) => stage.id === deactivatingStageId) ?? null;
  const deactivatingCountValue = deactivatingStage ? summaries.find((item) => item.stageId === deactivatingStage.id)?.count : null;
  const deactivatingCount = typeof deactivatingCountValue === "number" || (typeof deactivatingCountValue === "string" && /^\d+$/.test(deactivatingCountValue)) ? String(deactivatingCountValue) : null;
  const requestDeactivation = (stageId: string) => {
    setDeactivatingStageId(stageId);
    setReplacementStageId(active.find((stage) => stage.id !== stageId)?.id ?? "");
  };
  const changeOrder = (index: number, delta: number) => {
    const next = [...active];
    const target = index + delta;
    if (busy || target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target]!, next[index]!];
    void onReorder(next.map(({ id, version }) => ({ id, expectedVersion: version })));
  };
  return <div className="crm-modal-backdrop fixed inset-0 z-[var(--layer-modal)] flex items-center justify-center bg-slate-950/40 p-3" role="presentation">
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Gerenciar colunas do funil" tabIndex={-1} className={`crm-modal-panel flex max-h-[calc(100dvh-1.5rem)] w-full flex-col overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-xl transition-[max-width] duration-200 motion-reduce:transition-none ${deactivatingStage ? "max-w-5xl" : "max-w-2xl"}`}>
      <header className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-100 px-5 py-4"><div><h2 className="text-base font-bold text-slate-900">Gerenciar colunas do funil</h2><p className="mt-0.5 text-xs text-slate-500">Crie, edite e organize as etapas do pipeline</p></div><button className={secondary} onClick={close} aria-label="Fechar configuração">Fechar</button></header>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
        <div className="min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          <form className="grid gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 sm:grid-cols-[minmax(10rem,1fr)_auto_auto]" onSubmit={async (event) => { event.preventDefault(); const form = event.currentTarget; const data = new FormData(form); const saved = await onCreate({ name: String(data.get("name") || "").trim(), color: newStageColor }); if (saved) form.reset(); }}>
            <input name="name" aria-label="Nome da nova etapa" required maxLength={120} className={input} placeholder="Nome da nova etapa" /><CRMColorPicker value={newStageColor} onChange={setNewStageColor} label="Cor da nova etapa" disabled={busy} /><button className={primary} disabled={busy}>Adicionar coluna</button>
          </form>
          <section aria-label="Etapas ativas" className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <h3 className="border-b border-slate-100 px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Etapas atuais do pipeline ({active.length})</h3>
            {active.map((stage, index) => <StageConfigurationRow key={stage.id} stage={stage} index={index} last={index === active.length - 1} openCount={summaries.find((item) => item.stageId === stage.id)?.count} choices={active.filter((candidate) => candidate.id !== stage.id)} busy={busy} onSave={(body) => onUpdate(stage.id, { ...body, expectedVersion: stage.version })} onMove={(delta) => changeOrder(index, delta)} deactivating={deactivatingStageId === stage.id} onRequestDeactivate={() => requestDeactivation(stage.id)} onCancelDeactivate={() => setDeactivatingStageId(null)} />)}
            {active.length === 0 && <p className="px-3 py-6 text-center text-sm text-slate-500">Nenhuma etapa ativa.</p>}
          </section>
          {inactive.length > 0 && <section><h3 className="mb-1 text-xs font-semibold text-slate-500">Etapas desativadas</h3>{inactive.map((stage) => <p key={stage.id} className="border-t border-slate-100 py-2 text-xs text-slate-500">{stage.name} · preservada no histórico</p>)}</section>}
        </div>
        <AnimatePresence initial={false}>
          {deactivatingStage && <motion.aside key={deactivatingStage.id} aria-label={`Confirmar desativação de ${deactivatingStage.name}`} initial={reduceMotion ? false : { opacity: 0, x: 18 }} animate={{ opacity: 1, x: 0 }} exit={reduceMotion ? undefined : { opacity: 0, x: 18 }} transition={{ duration: reduceMotion ? 0 : 0.2, ease: "easeOut" }} className="flex max-h-[42%] min-h-0 shrink-0 flex-col border-t border-amber-200 bg-amber-50/50 lg:max-h-none lg:w-80 lg:border-l lg:border-t-0 xl:w-96">
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
              <div><p className="text-sm font-bold text-slate-900">Desativar “{deactivatingStage.name}”?</p><p className="mt-2 text-sm leading-5 text-slate-600">{deactivatingCount === null ? "Os negócios abertos nesta etapa serão transferidos para a etapa escolhida." : `${deactivatingCount} ${deactivatingCount === "1" ? "negócio aberto será transferido" : "negócios abertos serão transferidos"} ao desativar esta etapa.`}</p></div>
              <label className="block text-xs font-semibold text-slate-600" htmlFor="crm-stage-replacement">Etapa substituta<select id="crm-stage-replacement" className={input + " mt-1"} value={replacementStageId} onChange={(event) => setReplacementStageId(event.target.value)}><option value="">Selecione uma etapa</option>{active.filter((stage) => stage.id !== deactivatingStage.id).map((stage) => <option key={stage.id} value={stage.id}>{stage.name}</option>)}</select></label>
            </div>
            <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-amber-200 bg-white/80 p-3"><button type="button" className={secondary} disabled={busy} onClick={() => setDeactivatingStageId(null)}>Cancelar</button><button type="button" className={primary} disabled={busy || !replacementStageId} onClick={async () => { if (await onDeactivate(deactivatingStage.id, { replacementStageId, expectedVersion: deactivatingStage.version })) setDeactivatingStageId(null); }}>{busy ? "Desativando…" : "Confirmar desativação"}</button></div>
          </motion.aside>}
        </AnimatePresence>
      </div>
      <footer className="flex shrink-0 justify-end border-t border-slate-100 bg-white px-4 py-3"><button type="button" className={secondary} onClick={close}>Concluir</button></footer>
    </div>
  </div>;
}

function StageConfigurationRow({ stage, index, last, openCount, choices, busy, onSave, onMove, deactivating, onRequestDeactivate, onCancelDeactivate }: {
  stage: CrmStage; index: number; last: boolean; openCount: unknown; choices: CrmStage[]; busy: boolean; onSave: (body: Row) => Promise<boolean>; onMove: (delta: number) => void; deactivating: boolean; onRequestDeactivate: () => void; onCancelDeactivate: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [editColor, setEditColor] = useState(stage.color ?? CRM_COLOR_PALETTE[0][1]);
  const count = typeof openCount === "number" || (typeof openCount === "string" && /^\d+$/.test(openCount)) ? String(openCount) : null;
  return <article className="border-b border-slate-100 px-3 py-2.5 last:border-b-0">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2.5"><span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: stage.color ?? "#94a3b8" }} /><div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5"><span className="max-w-64 truncate text-sm font-semibold text-slate-800">{stage.name}</span>{count !== null && <span className="text-[11px] text-slate-500">{count} {count === "1" ? "negócio aberto" : "negócios abertos"}</span>}{stage.defaultProbability != null && <span className="text-[11px] text-slate-500">· {stage.defaultProbability}%</span>}</div></div>
      <div className="flex shrink-0 items-center gap-0.5"><button type="button" className={secondary + " h-8 min-h-8 w-8 px-0"} disabled={busy || index === 0} aria-label={`Mover ${stage.name} para cima`} onClick={() => onMove(-1)}>↑</button><button type="button" className={secondary + " h-8 min-h-8 w-8 px-0"} disabled={busy || last} aria-label={`Mover ${stage.name} para baixo`} onClick={() => onMove(1)}>↓</button><button type="button" className={secondary + " h-8 min-h-8 px-2.5"} disabled={busy} aria-label={`Editar etapa ${stage.name}`} onClick={() => { setEditing((current) => { if (!current) setEditColor(stage.color ?? CRM_COLOR_PALETTE[0][1]); return !current; }); if (!editing) onCancelDeactivate(); }}><Pencil size={13} /><span className="hidden sm:inline">Editar</span></button><button type="button" className={`h-8 rounded-lg px-2 text-xs font-semibold hover:bg-slate-100 disabled:opacity-50 ${deactivating ? "bg-amber-50 text-amber-800" : "text-slate-500"}`} disabled={busy || choices.length === 0} aria-expanded={deactivating} onClick={() => { if (deactivating) onCancelDeactivate(); else { setEditing(false); onRequestDeactivate(); } }}>Desativar</button></div>
    </div>
    {editing && <form className="mt-2 grid gap-2 rounded-lg bg-slate-50 p-2 sm:grid-cols-[minmax(9rem,1fr)_auto_auto_auto]" onSubmit={async (event) => { event.preventDefault(); const data = new FormData(event.currentTarget); const saved = await onSave({ name: String(data.get("name") || "").trim(), color: editColor }); if (saved) setEditing(false); }}>
      <input name="name" required maxLength={120} defaultValue={stage.name} className={input} aria-label={`Nome da etapa ${stage.name}`} /><CRMColorPicker value={editColor} onChange={setEditColor} label={`Cor da etapa ${stage.name}`} disabled={busy} /><button className={primary} disabled={busy}>Salvar</button><button type="button" className={secondary} disabled={busy} onClick={() => { setEditColor(stage.color ?? CRM_COLOR_PALETTE[0][1]); setEditing(false); }}>Cancelar</button>
    </form>}
  </article>;
}

function ActivityRow({ activity, team, isOwner, canComplete, busy, onComplete, onReassign }: { activity: CrmActivity; team: TeamMember[]; isOwner: boolean; canComplete: boolean; busy: boolean; onComplete: () => void; onReassign: (id: string) => void }) {
  return <article className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center"><div><b className="text-sm">{activity.description}</b><p className="mt-1 text-xs text-slate-500">{activity.type} · {new Date(activity.dueAt).toLocaleString("pt-BR")} · {team.find((m) => m.membershipId === activity.ownerMembershipId)?.name ?? "Responsável"}</p><span className="text-xs text-slate-500">{activity.status}</span></div><div className="flex gap-2">{isOwner && activity.status === "OPEN" && <select aria-label="Reatribuir atividade" className="max-w-40 rounded-lg border px-2 py-1 text-xs" value={activity.ownerMembershipId} onChange={(e) => onReassign(e.target.value)}>{team.map((m) => <option key={m.membershipId} value={m.membershipId}>{m.name}</option>)}</select>}{canComplete && activity.status === "OPEN" && <button disabled={busy} className={secondary} onClick={onComplete}>Concluir</button>}</div></article>;
}

export function CustomersEditable({ client, page, isOwner, canManageCustomerRecords, archivedView, membershipId, team, teamLoading, teamError, isBusy, selected, selectedRecord, customerDetailsLoaded, contactRequest, farms, contacts, onBack, onLifecycleChanged, onShow, onFarm, onContact, onPatchCustomer, onPatchFarm, onPatchContact, onCreate }: { client: ReturnType<typeof createCrmClient>; page: Page<CrmCustomer>; isOwner: boolean; canManageCustomerRecords: boolean; archivedView: boolean; membershipId: string; team: TeamMember[]; teamLoading: boolean; teamError: string; isBusy: boolean; selected: string | null; selectedRecord: CrmCustomer | null; customerDetailsLoaded: boolean; contactRequest: { customerId: string; requestId: number } | null; farms: CrmFarm[]; contacts: Row[]; onBack: () => void; onLifecycleChanged: (change: "assigned" | "archived" | "restored") => Promise<void>; onShow: (id: string) => Promise<CrmCustomer | null>; onFarm: (id: string, body: Row) => Promise<boolean>; onContact: (id: string, body: Row) => Promise<boolean>; onPatchCustomer: (id: string, body: Row) => Promise<boolean>; onPatchFarm: (id: string, body: Row) => Promise<boolean>; onPatchContact: (id: string, body: Row) => Promise<boolean>; onCreate: () => void }) {
  const [openCustomerMenuId, setOpenCustomerMenuId] = useState<string | null>(null);
  const [editCustomer, setEditCustomer] = useState<string | null>(null);
  const [customerDirty, setCustomerDirty] = useState(false);
  const [customerNameValid, setCustomerNameValid] = useState(true);
  const [editFarm, setEditFarm] = useState<string | null>(null);
  const [editContact, setEditContact] = useState<string | null>(null);
  const active = resolveCrmCustomerRecord(page.items, selectedRecord, selected);
  const shownFarms = active ? farms.filter((farm) => farm.customerId === active.id) : [];
  const [section, setSection] = useState<"profile" | "farms" | "contacts">("profile");
  const [addingFarm, setAddingFarm] = useState(false);
  const [addingContact, setAddingContact] = useState(false);
  const [contactOwnerId, setContactOwnerId] = useState("");
  const [contactErrors, setContactErrors] = useState<{ name?: string; phoneE164?: string; email?: string }>({});
  const handledContactRequestRef = useRef<number | null>(null);
  useEffect(() => {
    if (!contactRequest || contactRequest.customerId !== selected || active?.id !== selected || handledContactRequestRef.current === contactRequest.requestId) return;
    handledContactRequestRef.current = contactRequest.requestId;
    setSection("contacts"); setEditCustomer(null); setEditFarm(null); setEditContact(null); setAddingFarm(false); setAddingContact(true); setContactErrors({});
    setContactOwnerId(isOwner ? team[0]?.membershipId ?? "" : membershipId);
  }, [active?.id, contactRequest, isOwner, membershipId, selected, team]);
  const stateOptions = BRAZILIAN_STATES;
  const hasOpenCustomerForm = Boolean(editCustomer || editFarm || editContact || addingFarm || addingContact);
  const discardCustomerForms = () => {
    if (hasOpenCustomerForm && !window.confirm("Descartar as alterações não salvas deste cadastro?")) return false;
    setCustomerDirty(false); setEditCustomer(null); setEditFarm(null); setEditContact(null); setAddingFarm(false); setAddingContact(false); setContactErrors({});
    return true;
  };
  const contactPayload = (form: HTMLFormElement, ownerMembershipId?: string): Row | null => {
    const data = new FormData(form);
    const name = String(data.get("name") || "").trim();
    const phone = String(data.get("phoneE164") || "");
    const email = String(data.get("email") || "");
    const errors = { name: name ? "" : "Informe o nome do contato.", phoneE164: validateCrmPhoneInput(phone), email: validateCrmEmailInput(email) };
    setContactErrors(errors);
    if (errors.name || errors.phoneE164 || errors.email) return null;
    return { name, ...(ownerMembershipId ? { ownerMembershipId } : {}), phoneE164: normalizeCrmPhoneInput(phone), email: email.trim() || null, role: String(data.get("role") || "").trim() || null };
  };
  return <div className="grid min-w-0 grid-cols-1 gap-4 xl:grid-cols-[320px_minmax(720px,900px)]">
    <aside className={`min-w-0 rounded-2xl border border-slate-200 bg-white p-3 ${selected ? "hidden xl:block" : "block"}`}>
      <div className="flex items-center justify-between gap-2 px-2 py-1"><h2 className="text-sm font-bold text-slate-800">Clientes ({page.items.length})</h2>{canManageCustomerRecords && <button type="button" className={secondary} onClick={onCreate} aria-label="Novo cliente"><Plus size={16} /><span className="hidden sm:inline">Novo</span></button>}</div>
      <div className="mt-3 space-y-1" aria-label="Lista de clientes">{page.items.map((customer) => <CRMCustomerCard key={customer.id} customer={customer} selected={selected === customer.id} isOwner={isOwner} canEdit={canManageCustomerRecords} ownerName={customer.ownerMembershipId ? team.find((member) => member.membershipId === customer.ownerMembershipId)?.name ?? "não disponível" : null} ownerPeers={team.map((member) => member.name)} menuOpen={openCustomerMenuId === customer.id} onMenuOpenChange={(open) => setOpenCustomerMenuId((current) => open ? toggleCustomerMenu(current, customer.id) : current === customer.id ? null : current)} onOpen={() => { if (!discardCustomerForms()) return; void onShow(customer.id); setSection("profile"); }} onEdit={async () => { if (!discardCustomerForms()) return; setSection("profile"); if (customerDetailsLoaded && selected === customer.id) setEditCustomer(customer.id); else if (await onShow(customer.id)) setEditCustomer(customer.id); }} />)}{page.items.length === 0 && <div className="px-3 py-8 text-center"><p className="text-sm text-slate-600">{archivedView ? "Nenhum cliente arquivado encontrado." : "Nenhum cliente encontrado."}</p>{canManageCustomerRecords && !archivedView && <button type="button" className={primary + " mt-3"} onClick={onCreate}><Plus size={15} />Criar primeiro cliente</button>}</div>}</div>
    </aside>
    <section className={`min-w-0 w-full justify-self-center border border-slate-200 bg-white p-4 sm:p-5 xl:max-w-[900px] ${selected ? "block min-h-[calc(100dvh-8rem)] rounded-none border-0 xl:min-h-0 xl:rounded-2xl xl:border" : "hidden rounded-2xl xl:block"}`}>
      {!active ? <div className="flex min-h-56 flex-col items-center justify-center text-center"><p className="text-sm font-semibold text-slate-700">Selecione um cliente</p><p className="mt-1 text-xs text-slate-500">Os dados cadastrais, fazendas e contatos serão exibidos aqui.</p></div> : <>
        <button type="button" className="mb-2 rounded-lg px-2 py-1 text-xs font-semibold text-emerald-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-600 xl:hidden" onClick={() => { if (discardCustomerForms()) onBack(); }}>‹ Voltar à lista</button>
        <header className="sticky top-0 z-20 -mx-4 flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 bg-white/95 px-4 pb-3 pt-2 backdrop-blur sm:-mx-5 sm:px-5"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h2 className="truncate text-lg font-bold text-slate-900">{active.displayName}</h2>{active.archivedAt && <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800">Arquivado</span>}</div>{active.personKind && <p className="mt-0.5 text-sm text-slate-500">{active.personKind === "PERSON" ? "Pessoa" : "Empresa"}</p>}</div>{canManageCustomerRecords && !active.archivedAt && section === "profile" && !editCustomer && <button type="button" disabled={!customerDetailsLoaded || isBusy} className={secondary} onClick={async () => { setCustomerDirty(false); if (customerDetailsLoaded) setEditCustomer(active.id); else if (await onShow(active.id)) setEditCustomer(active.id); }}>{customerDetailsLoaded ? "Editar cadastro" : "Carregando cadastro…"}</button>}</header>
        <nav role="tablist" aria-label="Seções do cadastro do cliente" className="crm-customer-tabs my-3 flex gap-1 overflow-x-auto border-b border-slate-100" onKeyDown={(event) => { const keys = ["ArrowLeft", "ArrowRight", "Home", "End"]; if (!keys.includes(event.key)) return; const tabs = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=tab]")]; const index = tabs.indexOf(event.target as HTMLButtonElement); if (index < 0) return; event.preventDefault(); const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length; tabs[next]?.focus(); tabs[next]?.click(); }}>{([["profile", "Dados cadastrais"], ["farms", `Fazendas (${shownFarms.length})`], ["contacts", `Contatos (${contacts.length})`]] as const).map(([key, label]) => <button id={`crm-customer-tab-${key}`} key={key} role="tab" aria-selected={section === key} aria-controls={`crm-customer-panel-${key}`} tabIndex={section === key ? 0 : -1} type="button" onClick={() => setSection(key)} className={`crm-customer-tab shrink-0 border-b-2 px-3 py-2 text-sm font-semibold ${section === key ? "border-emerald-600 text-emerald-800" : "border-transparent text-slate-500 hover:text-slate-800"}`}>{label}</button>)}</nav>
        <div id="crm-customer-panel-profile" role="tabpanel" tabIndex={0} className="crm-customer-panel" aria-labelledby="crm-customer-tab-profile" hidden={section !== "profile"}>{(editCustomer === active.id ? <form className="crm-customer-edit-form max-w-3xl space-y-3" onChange={(e) => { const d = new FormData(e.currentTarget); const name = String(d.get("displayName") || "").trim(); setCustomerNameValid(Boolean(name)); setCustomerDirty(name !== active.displayName || String(d.get("personKind") || "") !== (active.personKind ?? "") || String(d.get("notes") || "") !== (active.notes ?? "")); }} onSubmit={(e) => { e.preventDefault(); const d = new FormData(e.currentTarget); void onPatchCustomer(active.id, buildCrmCustomerProfilePatch(active, { displayName: String(d.get("displayName") || ""), personKind: String(d.get("personKind") || ""), notes: String(d.get("notes") || "") })).then((saved) => { if (saved) { setCustomerDirty(false); setEditCustomer(null); } }); }}><div className="grid gap-3 md:grid-cols-2"><label className="text-xs font-semibold text-slate-600">Nome do cliente<input name="displayName" required maxLength={240} autoFocus defaultValue={active.displayName} className={input + " mt-1"} /></label><label className="text-xs font-semibold text-slate-600">Tipo<select name="personKind" defaultValue={active.personKind ?? ""} className={input + " mt-1"}><option value="">Não informado</option><option value="PERSON">Pessoa</option><option value="COMPANY">Empresa</option></select></label></div><label className="block text-xs font-semibold text-slate-600">Observações<textarea name="notes" defaultValue={active.notes ?? ""} className={input + " mt-1 min-h-24"} placeholder="Observações (opcional)" /></label><div className="flex justify-end gap-2"><button type="button" className={secondary} onClick={() => { if (customerDirty && !window.confirm("Descartar as alterações não salvas deste cliente?")) return; setCustomerDirty(false); setCustomerNameValid(true); setEditCustomer(null); }}>Cancelar</button><button className={primary} disabled={!customerDirty || !customerNameValid || isBusy}>{isBusy ? "Salvando…" : "Salvar alterações"}</button></div></form> : <dl className="grid max-w-3xl gap-4 md:grid-cols-2"><div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-400">Nome</dt><dd className="mt-1 text-sm font-medium text-slate-800">{active.displayName}</dd></div>{active.personKind && <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-400">Tipo</dt><dd className="mt-1 text-sm text-slate-700">{active.personKind === "PERSON" ? "Pessoa" : "Empresa"}</dd></div>}{active.notes && <div className="md:col-span-2"><dt className="text-xs font-semibold uppercase tracking-wide text-slate-400">Observações</dt><dd className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{active.notes}</dd></div>}</dl>)}
        <CRMCustomerLifecyclePanel customer={active} client={client} isOwner={isOwner} archivedView={archivedView} team={team} teamLoading={teamLoading} teamError={teamError} onChanged={onLifecycleChanged} onOpenCustomer={(id) => { if (!discardCustomerForms()) return; onShow(id); setSection("profile"); }} /></div>
        <div id="crm-customer-panel-farms" role="tabpanel" tabIndex={0} className="crm-customer-panel" aria-labelledby="crm-customer-tab-farms" hidden={section !== "farms"}><div className="max-w-4xl"><div className="mb-3 flex items-center justify-between gap-2"><h3 className="text-sm font-bold">Fazendas vinculadas</h3>{canManageCustomerRecords && !addingFarm && <button type="button" className={secondary} onClick={() => setAddingFarm(true)}><Plus size={14} />+ Nova fazenda</button>}</div><div className="space-y-2">{shownFarms.map((farm) => <article key={farm.id} className="rounded-xl border border-slate-100 px-3 py-3"><div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-sm font-semibold">{farm.name}</p><p className="mt-0.5 text-xs text-slate-500">{[farm.municipality, farm.state].filter(Boolean).join(" / ") || "Local não informado"}</p></div>{canManageCustomerRecords && <button type="button" className="text-xs font-semibold text-emerald-700" onClick={() => { if (editFarm === farm.id) { if (discardCustomerForms()) setEditFarm(null); } else { if (!discardCustomerForms()) return; setEditFarm(farm.id); } }}>Editar</button>}</div>{editFarm === farm.id && <form className="mt-3 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); const d = new FormData(e.currentTarget); void onPatchFarm(farm.id, { expectedVersion: farm.version, name: String(d.get("name") || "").trim(), municipality: String(d.get("municipality") || "") || null, state: String(d.get("state") || "") || null }).then((saved) => { if (saved) setEditFarm(null); }); }}><input name="name" required defaultValue={farm.name} className={input} aria-label="Nome da fazenda" /><input name="municipality" defaultValue={farm.municipality ?? ""} className={input} aria-label="Município" /><select name="state" defaultValue={farm.state ?? ""} className={input} aria-label="UF"><option value="">Selecione o estado</option>{stateOptions.map(([code, name]) => <option key={code} value={code}>{code} — {name}</option>)}</select><div className="flex gap-2 sm:col-span-2"><button className={primary} disabled={isBusy}>{isBusy ? "Salvando fazenda…" : "Salvar fazenda"}</button><button type="button" className={secondary} onClick={() => { if (discardCustomerForms()) setEditFarm(null); }}>Cancelar</button></div></form>}</article>)}{shownFarms.length === 0 && <p className="rounded-xl border border-dashed border-slate-200 p-5 text-center text-sm text-slate-500">Nenhuma fazenda cadastrada para este cliente.</p>}</div>{addingFarm && <form className="crm-progressive-form mt-3 max-w-2xl rounded-xl border border-slate-200 bg-slate-50 p-3" onSubmit={(e) => { e.preventDefault(); const d = new FormData(e.currentTarget); const form = e.currentTarget; const stateValue = String(d.get("state") || ""); void onFarm(active.id, { name: String(d.get("name") || "").trim(), municipality: String(d.get("municipality") || "") || null, state: stateValue || null }).then((saved) => { if (saved) { form.reset(); setAddingFarm(false); } }); }}><h4 className="mb-2 text-sm font-semibold">Nova fazenda</h4><div className="grid gap-2 sm:grid-cols-2"><input name="name" required className={input} placeholder="Ex.: Fazenda Alvorada" /><input name="municipality" className={input} placeholder="Ex.: Cuiabá" /><select name="state" className={input} defaultValue=""><option value="">Selecione o estado</option>{stateOptions.map(([code, name]) => <option key={code} value={code}>{code} — {name}</option>)}</select></div><div className="mt-3 flex justify-end gap-2"><button type="button" className={secondary} onClick={() => { if (discardCustomerForms()) setAddingFarm(false); }}>Cancelar</button><button className={primary} disabled={isBusy}>{isBusy ? "Salvando fazenda…" : "Salvar fazenda"}</button></div></form>}</div></div>
        <div id="crm-customer-panel-contacts" role="tabpanel" tabIndex={0} className="crm-customer-panel" aria-labelledby="crm-customer-tab-contacts" hidden={section !== "contacts"}><div className="max-w-4xl"><div className="mb-3 flex items-center justify-between gap-2"><h3 className="text-sm font-bold">Contatos comerciais</h3>{!addingContact && <button type="button" className={secondary} onClick={() => { setContactOwnerId(team[0]?.membershipId ?? ""); setContactErrors({}); setAddingContact(true); }}><Plus size={14} />+ Novo contato</button>}</div><div className="space-y-2">{contacts.map((contact) => { const canEdit = isOwner || contact.ownerMembershipId === membershipId; return <article key={String(contact.id)} className="rounded-xl border border-slate-100 px-3 py-3"><div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-sm font-semibold">{String(contact.name)}</p><p className="mt-0.5 text-xs text-slate-500">{[contact.role, formatCrmPhoneInput(String(contact.phoneE164 ?? "")), contact.email].filter(Boolean).join(" · ") || "Sem contato informado"}</p>{(isOwner ? team.find((member) => member.membershipId === contact.ownerMembershipId)?.name : contact.ownerMembershipId === membershipId ? "Você" : null) && <p className="mt-1 text-xs text-slate-500">Responsável: {isOwner ? team.find((member) => member.membershipId === contact.ownerMembershipId)?.name : "Você"}</p>}</div>{canEdit && <button type="button" className="text-xs font-semibold text-emerald-700" onClick={() => { if (editContact === String(contact.id)) { if (discardCustomerForms()) setEditContact(null); } else { if (!discardCustomerForms()) return; setContactOwnerId(String(contact.ownerMembershipId ?? "")); setEditContact(String(contact.id)); } }}>Editar</button>}</div>{editContact === contact.id && <form className="crm-progressive-form mt-3 grid gap-2 sm:grid-cols-2" noValidate onSubmit={(e) => { e.preventDefault(); const ownerChange = isOwner && contactOwnerId && contactOwnerId !== contact.ownerMembershipId ? contactOwnerId : undefined; const payload = contactPayload(e.currentTarget, ownerChange); if (!payload) return; void onPatchContact(String(contact.id), { ...payload, expectedVersion: contact.version }).then((saved) => { if (saved) setEditContact(null); }); }}>{isOwner && <CRMCustomerOwnerCombobox team={team} id={`crm-contact-owner-${contact.id}`} label="Responsável pelo contato" value={contactOwnerId || String(contact.ownerMembershipId ?? "")} onChange={setContactOwnerId} loading={teamLoading} error={teamError ? "Não foi possível carregar os responsáveis." : ""} allowUnassigned={false} />}<input name="name" required defaultValue={String(contact.name)} className={input} aria-label="Nome do contato" aria-invalid={Boolean(contactErrors.name)} aria-describedby="crm-contact-edit-name-error" />{(contactErrors.name || contactErrors.phoneE164 || contactErrors.email) && <div role="alert" className="sm:col-span-2 space-y-1 text-xs text-rose-700">{contactErrors.name && <p id="crm-contact-edit-name-error">{contactErrors.name}</p>}{contactErrors.phoneE164 && <p id="crm-contact-edit-phone-error">{contactErrors.phoneE164}</p>}{contactErrors.email && <p id="crm-contact-edit-email-error">{contactErrors.email}</p>}</div>}<input name="phoneE164" type="tel" onChange={(event) => { event.currentTarget.value = formatCrmPhoneInput(event.currentTarget.value); }} defaultValue={formatCrmPhoneInput(String(contact.phoneE164 ?? ""))} className={input} aria-label="Telefone" aria-invalid={Boolean(contactErrors.phoneE164)} aria-describedby="crm-contact-edit-phone-error" /><input name="email" type="email" defaultValue={String(contact.email ?? "")} className={input} aria-label="E-mail" aria-invalid={Boolean(contactErrors.email)} aria-describedby="crm-contact-edit-email-error" /><input name="role" defaultValue={String(contact.role ?? "")} className={input} aria-label="Função" /><div className="flex gap-2 sm:col-span-2"><button className={primary} disabled={isBusy || (isOwner && contactOwnerId !== contact.ownerMembershipId && (teamLoading || Boolean(teamError)))}>{isBusy ? "Salvando contato…" : "Salvar contato"}</button><button type="button" className={secondary} onClick={() => { if (discardCustomerForms()) setEditContact(null); }}>Cancelar</button></div></form>}</article>; })}{contacts.length === 0 && <p className="rounded-xl border border-dashed border-slate-200 p-5 text-center text-sm text-slate-500">Nenhum contato comercial cadastrado.</p>}</div>{addingContact && <form className="crm-progressive-form mt-3 max-w-2xl rounded-xl border border-slate-200 bg-slate-50 p-3" noValidate onSubmit={(e) => { e.preventDefault(); const ownerMembershipId = isOwner ? (contactOwnerId || team[0]?.membershipId || "") : ""; const payload = contactPayload(e.currentTarget, ownerMembershipId); if (!payload) return; const form = e.currentTarget; void onContact(active.id, payload).then((saved) => { if (saved) { form.reset(); setAddingContact(false); setContactErrors({}); } }); }}><h4 className="mb-2 text-sm font-semibold">Novo contato</h4>{(contactErrors.name || contactErrors.phoneE164 || contactErrors.email) && <div role="alert" className="mb-2 space-y-1 text-xs text-rose-700">{contactErrors.name && <p id="crm-contact-create-name-error">{contactErrors.name}</p>}{contactErrors.phoneE164 && <p id="crm-contact-create-phone-error">{contactErrors.phoneE164}</p>}{contactErrors.email && <p id="crm-contact-create-email-error">{contactErrors.email}</p>}</div>}<div className="grid gap-2 sm:grid-cols-2"><input name="name" required aria-invalid={Boolean(contactErrors.name)} aria-describedby="crm-contact-create-name-error" className={input} placeholder="Ex.: João Ferreira" /><input name="phoneE164" type="tel" onChange={(event) => { event.currentTarget.value = formatCrmPhoneInput(event.currentTarget.value); }} aria-label="Telefone" aria-invalid={Boolean(contactErrors.phoneE164)} aria-describedby="crm-contact-create-phone-error" className={input} placeholder="Ex.: (11) 98765-4321" /><input name="email" type="text" inputMode="email" aria-label="E-mail" aria-invalid={Boolean(contactErrors.email)} aria-describedby="crm-contact-create-email-error" className={input} placeholder="Ex.: joao@fazenda.com.br" /><input name="role" className={input} placeholder="Ex.: Diretor comercial" />{isOwner && <CRMCustomerOwnerCombobox team={team} id="crm-contact-owner" label="Responsável pelo contato" value={contactOwnerId || team[0]?.membershipId || ""} onChange={setContactOwnerId} loading={teamLoading} error={teamError ? "Não foi possível carregar os responsáveis." : ""} allowUnassigned={false} />}</div><div className="mt-3 flex justify-end gap-2"><button type="button" className={secondary} onClick={() => { if (discardCustomerForms()) setAddingContact(false); }}>Cancelar</button><button className={primary} disabled={isBusy || (isOwner && (teamLoading || Boolean(teamError) || team.length === 0))}>{isBusy ? "Salvando contato…" : isOwner && teamLoading ? "Carregando responsáveis…" : isOwner && teamError ? "Responsáveis indisponíveis" : "Salvar contato"}</button></div></form>}</div></div>
      </>}
    </section>
  </div>;
}

export function CommercialPanel({ tab, goals, performance, metrics, pipelineMetrics, people, team, period, setPeriod }: { tab: "metas" | "metricas"; goals: CrmGoal[]; performance: Row[]; metrics: Row | null; pipelineMetrics: Row[]; people: Row[]; team: TeamMember[]; period: { from: string; to: string }; setPeriod: (value: { from: string; to: string }) => void }) {
  const periodControls = <div className="grid gap-2 sm:grid-cols-2"><label className="text-xs text-slate-500">Início<input aria-label="Início do período" type="date" className={input} value={period.from} onChange={(e) => setPeriod({ ...period, from: e.target.value })} /></label><label className="text-xs text-slate-500">Fim exclusivo<input aria-label="Fim exclusivo do período" type="date" className={input} value={period.to} onChange={(e) => setPeriod({ ...period, to: e.target.value })} /></label></div>;
  if (tab === "metas") return <div className="space-y-3">{periodControls}{goals.map((goal) => { const result = performance.find((p) => (p.goal as Row | undefined)?.id === goal.id); const ownerName = team.find((m) => m.membershipId === goal.ownerMembershipId)?.name; const fullName = ownerName ? formatFullName(ownerName) : "Consultor não disponível"; return <article key={goal.id} className="rounded-2xl border bg-white p-5"><p title={fullName} aria-label={fullName} className="text-xs font-bold uppercase text-slate-500">{ownerName ? formatShortName(ownerName, team.map((member) => member.name)) : fullName} · {goal.periodStart} – {goal.periodEnd}</p><p className="mt-2 text-2xl font-black">{brl(goal.targetValue)}</p><p className="mt-1 text-sm text-slate-600">Realizado {brl(String(result?.actualValue ?? "0"))} · Atingimento {String(result?.attainmentPercent ?? "0")}%</p></article>; })}{goals.length === 0 && <Banner>Não há metas no período selecionado.</Banner>}</div>;
  if (!metrics) return <section className="space-y-4">{periodControls}<Banner>Métricas indisponíveis. Atualize para consultar os agregados desta organização.</Banner></section>;
  const open = metrics?.open as Row | undefined;
  const closed = metrics?.closedInPeriod as Row | undefined;
  const cohort = metrics?.cohort as Row | undefined;
  const evolution = Array.isArray(metrics?.evolution) ? metrics.evolution as Row[] : [];
  return <section className="space-y-4">{periodControls}<div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><Metric label="Oportunidades" value={open?.count == null ? "—" : String(open.count)} /><Metric label="Volume total em aberto" value={open?.estimatedAmount == null ? "—" : brl(String(open.estimatedAmount))} /><Metric label="Ganhos no período" value={closed?.wonCount == null ? "—" : String(closed.wonCount)} /><Metric label="Valor de negócios ganhos" value={closed?.contractedRevenue == null ? "—" : brl(String(closed.contractedRevenue))} /><Metric label="Conversão da coorte" value={cohort?.conversionPercent == null ? "—" : `${String(cohort.conversionPercent)}%`} /><Metric label="Ticket médio de oportunidades" value={brl(open?.averageEstimatedAmount == null ? null : String(open.averageEstimatedAmount))} /><Metric label="Ticket médio de vendas" value={brl(closed?.averageSaleAmount == null ? null : String(closed.averageSaleAmount))} /><Metric label="Perdidos na coorte" value={cohort?.lostCount == null ? "—" : String(cohort.lostCount)} /><Metric label="Consultores em atividade" value="Indisponível" /></div><h2 className="font-bold">Volume por etapa</h2><div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{pipelineMetrics.map((stage) => <article key={String(stage.stageId)} className="rounded-xl border bg-white p-4"><b>{String(stage.stageName)}</b><p className="mt-1 text-sm text-slate-600">{String(stage.count)} oportunidades · {brl(String(stage.estimatedAmount ?? "0"))}</p></article>)}</div><h2 className="font-bold">Evolução de vendas ganhas</h2><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{evolution.map((month) => <article key={String(month.month)} className="rounded-xl border bg-white p-4"><b>{String(month.month)}</b><p className="mt-1 text-sm text-slate-600">{String(month.wonCount)} ganhos · {brl(String(month.contractedRevenue ?? "0"))}</p></article>)}{evolution.length === 0 && <p className="text-sm text-slate-500">Sem vendas ganhas no período.</p>}</div><h2 className="font-bold">Desempenho por vendedor</h2><div className="grid gap-3 md:grid-cols-2">{people.map((p) => { const result = p.goal as Row | null; const goal = result?.goal as Row | undefined; const name = String(p.name ?? "Consultor não disponível"); const fullName = formatFullName(name); return <article key={String(p.ownerMembershipId)} className="rounded-2xl border bg-white p-4"><b title={fullName} aria-label={fullName}>{name === "Consultor não disponível" ? name : formatShortName(name, people.map((person) => String(person.name ?? "")))}</b><p className="mt-1 text-sm text-slate-600">{String(p.wonCount ?? 0)} ganhos · {brl(String(p.contractedRevenue ?? "0"))}</p>{goal && <p className="mt-1 text-xs text-slate-500">Meta {brl(String(goal.targetValue))} · atingimento {String(result?.attainmentPercent ?? "—")}%</p>}</article>; })}</div><p className="text-xs text-slate-500">Métricas calculadas pela API. O valor de negócios ganhos não representa dinheiro recebido. A API ainda não fornece uma contagem de consultores em atividade nem filtros de prioridade ou responsável para estes agregados.</p></section>;
}
function Metric({ label, value }: { label: string; value: string }) { return <article className="rounded-2xl border bg-white p-4"><p className="text-xs font-semibold text-slate-500">{label}</p><p className="mt-2 text-lg font-black">{value}</p></article>; }

function Composer({ title, description, close, children }: { title: string; description?: string; close: () => void; children: React.ReactNode }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogBehavior(dialogRef, close);
  return <div className="crm-modal-backdrop fixed inset-0 z-[var(--layer-modal)] flex items-center justify-center bg-slate-950/45 p-3" role="presentation"><div ref={dialogRef} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className="crm-modal-panel flex max-h-[calc(100dvh-1.5rem)] w-full max-w-[min(600px,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-xl"><header className="flex shrink-0 items-start justify-between gap-4 border-b border-slate-100 px-5 py-4"><div><h2 className="text-lg font-bold text-slate-900">{title}</h2>{description && <p className="mt-0.5 text-xs text-slate-500">{description}</p>}</div><button className={secondary} aria-label="Fechar formulário" onClick={close}><X size={16} /></button></header><div className="min-h-0 overflow-y-auto p-4 sm:p-5">{children}</div></div></div>;
}

function useDialogBehavior(dialogRef: React.RefObject<HTMLDivElement | null>, close: () => void) {
  const closeRef = useRef(close);
  useEffect(() => { closeRef.current = close; }, [close]);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const dialog = dialogRef.current;
    const focusables = () => dialog?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]');
    (focusables()?.[0] ?? dialog)?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); closeRef.current(); return; }
      if (event.key !== "Tab") return;
      const items = focusables();
      if (!items?.length) { event.preventDefault(); dialog?.focus(); return; }
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => { document.removeEventListener("keydown", onKeyDown); previous?.focus(); };
  }, []);
}

function crmServerDebug(event: string, details: Record<string, unknown>) {
  if (!(import.meta as ImportMeta & { env?: { DEV?: boolean } }).env?.DEV) return;
  try { if (window.localStorage.getItem("ceruti.crm.debug") === "1") console.debug("[CRM server]", { event, ...details }); }
  catch { /* development diagnostics are optional */ }
}
