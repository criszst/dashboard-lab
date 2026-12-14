import { ApiError, request } from "../../auth/api";

export type CrmPage<T> = { items: T[]; nextCursor: string | null };
export type CrmPriority = "LOW" | "NORMAL" | "HIGH" | "URGENT";
export type CrmOutcome = "OPEN" | "WON" | "LOST";
export type CrmPipeline = { id: string; organizationId: string; name: string; isDefault: boolean; status: string };
export type CrmStage = { id: string; organizationId: string; pipelineId: string; name: string; sortOrder: number; color: string | null; defaultProbability: number | null; isActive: boolean; version: number };
export type CrmDeal = {
  id: string; organizationId: string; pipelineId: string; stageId: string; ownerMembershipId: string;
  customerId: string | null; farmId: string | null; title: string; estimatedAmount: string | null;
  actualAmount: string | null; currency: string; priority: CrmPriority; probabilityOverride: number | null;
  expectedCloseOn: string | null; outcome: CrmOutcome; closedAt: string | null; closedByMembershipId: string | null;
  creditedMembershipId: string | null; lostReason: string | null; source: string | null; notes: string | null;
  version: number; createdAt: string; updatedAt: string; archivedAt: string | null;
};
export type CrmDealRecord = { deal: CrmDeal; pipeline?: { id: string; name: string }; stage: CrmStage; customer: { id: string; displayName: string; archivedAt?: string | null } | null; farm?: { id: string; name: string; municipality?: string | null; state?: string | null } | null; tags?: Array<{ id: string; name: string; color: string | null }> };
export type CrmCustomer = { id: string; organizationId: string; displayName: string; personKind: "PERSON" | "COMPANY" | null; notes?: string | null; ownerMembershipId?: string | null; archivedAt?: string | null; version: number; createdAt: string; updatedAt: string };
export type CrmCustomerDuplicate = { customer: { id: string; displayName: string; ownerMembershipId: string | null; archivedAt: string | null }; matchedBy: Array<"document" | "email" | "phone"> };
export type CrmCustomerAssignment = { id: string; ownerMembershipId: string | null; version: number };
export type CrmCustomerArchive = { id: string; version: number; archivedAt: string; archivedByMembershipId: string };
export type CrmCustomerRestore = { id: string; version: number };
export type CrmFarm = { id: string; organizationId: string; customerId: string; name: string; municipality: string | null; state: string | null; version: number };
export type CrmContact = { id: string; organizationId: string; customerId: string; ownerMembershipId: string; name: string; phoneE164: string | null; email: string | null; role: string | null; version: number };
// Create/update tag responses omit organizationId; listTags includes it. Keep it optional and scope writes through the CRM client's selected organization.
export type CrmTag = { id: string; organizationId?: string; name: string; color: string | null; emoji?: string | null; updatedAt: string };
export type CrmActivity = { id: string; organizationId: string; dealId: string; ownerMembershipId: string; type: "CALL" | "MEETING" | "VISIT" | "FOLLOW_UP" | "TASK"; status: "OPEN" | "DONE" | "CANCELED"; dueAt: string; completedAt: string | null; description: string; notes: string | null; version: number };
export type CrmDealInteractionType = "NOTE" | "PRODUCT_MENTIONED" | "OFFER_MADE" | "CALL" | "MEETING" | "VISIT" | "FOLLOW_UP_COMPLETED";
export type CrmDealInteraction = { id: string; organizationId: string; dealId: string; authorMembershipId: string; author: { membershipId: string; userId: string; name: string }; type: CrmDealInteractionType; title: string | null; content: string; productName: string | null; occurredAt: string | null; createdAt: string };
export type CrmDealInteractionQuery = { limit?: number; cursor?: string; type?: CrmDealInteractionType; from?: string; to?: string };
export type CrmDealInteractionInput = { type: CrmDealInteractionType; content: string; title?: string; productName?: string; occurredAt?: string };
export type CrmDealInteractionCreateResult = { result: CrmDealInteraction; replayed: boolean };
export type CrmGoal = { id: string; organizationId: string; ownerMembershipId: string; goalType: string; periodStart: string; periodEnd: string; targetValue: string; currency: string; version: number };
export type CrmListQuery = { limit?: number; cursor?: string; q?: string; pipelineId?: string; stageId?: string; outcome?: CrmOutcome; ownerMembershipId?: string; priority?: CrmPriority; tagId?: string; createdFrom?: string; createdTo?: string; expectedCloseFrom?: string; expectedCloseTo?: string; archived?: boolean };
type ClientOptions = { accessToken: string; organizationId: string; idempotencyKey?: () => string };
type JsonObject = Record<string, unknown>;

export function createCrmClient(options: ClientOptions) {
  const keyFactory = options.idempotencyKey ?? (() => globalThis.crypto.randomUUID());
  async function call<T>(path: string, method = "GET", body?: unknown, key?: string): Promise<T> {
    const organizationId = options.organizationId.trim();
    if (!organizationId) throw new ApiError("Organização não selecionada.", 409, "ORGANIZATION_SELECTION_REQUIRED");
    const headers = new Headers({ "x-organization-id": organizationId });
    if (body !== undefined) headers.set("content-type", "application/json");
    if (method !== "GET") headers.set("idempotency-key", key ?? keyFactory());
    return request<T>(path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, options.accessToken);
  }
  const queryPath = (path: string, query: Record<string, string | number | boolean | undefined>) => {
    const params = new URLSearchParams();
    for (const [name, value] of Object.entries(query)) if (value !== undefined && value !== "") params.set(name, String(value));
    const encoded = params.toString();
    return encoded ? `${path}?${encoded}` : path;
  };
  return {
    getPipeline: () => call<{ pipeline: CrmPipeline; stages: CrmStage[] }>("/dashboard/crm/pipeline"),
    listDeals: (query: CrmListQuery = {}) => call<CrmPage<CrmDealRecord>>(queryPath("/dashboard/crm/deals", query as Record<string, string | number | boolean | undefined>)),
    getDeal: (id: string) => call<CrmDealRecord>(`/dashboard/crm/deals/${encodeURIComponent(id)}`),
    createDeal: (body: JsonObject, idempotencyKey?: string) => call<CrmDealRecord>("/dashboard/crm/deals", "POST", body, idempotencyKey),
    patchDeal: (id: string, body: JsonObject) => call<CrmDealRecord>(`/dashboard/crm/deals/${encodeURIComponent(id)}`, "PATCH", body),
    moveDeal: (id: string, body: JsonObject) => call<CrmDealRecord>(`/dashboard/crm/deals/${encodeURIComponent(id)}/movements`, "POST", body),
    transferDeal: (id: string, body: JsonObject) => call<CrmDealRecord>(`/dashboard/crm/deals/${encodeURIComponent(id)}/transfer`, "POST", body),
    closeDeal: (id: string, body: JsonObject) => call<CrmDealRecord>(`/dashboard/crm/deals/${encodeURIComponent(id)}/close`, "POST", body),
    reopenLost: (id: string, body: JsonObject) => call<CrmDealRecord>(`/dashboard/crm/deals/${encodeURIComponent(id)}/reopen`, "POST", body),
    correctWon: (id: string, body: JsonObject) => call<CrmDealRecord>(`/dashboard/crm/deals/${encodeURIComponent(id)}/win-corrections`, "POST", body),
    archiveDeal: (id: string, expectedVersion: number) => call<unknown>(`/dashboard/crm/deals/${encodeURIComponent(id)}`, "DELETE", { expectedVersion }),
    restoreDeal: (id: string, expectedVersion: number) => call<unknown>(`/dashboard/crm/deals/${encodeURIComponent(id)}/restore`, "POST", { expectedVersion }),
    dealEvents: (id: string, query: { limit?: number; cursor?: string } = {}) => call<CrmPage<JsonObject>>(queryPath(`/dashboard/crm/deals/${encodeURIComponent(id)}/events`, query)),
    listDealInteractions: (id: string, query: CrmDealInteractionQuery = {}) => call<CrmPage<CrmDealInteraction>>(queryPath(`/dashboard/crm/deals/${encodeURIComponent(id)}/interactions`, query)),
    getDealInteraction: (dealId: string, interactionId: string) => call<CrmDealInteraction>(`/dashboard/crm/deals/${encodeURIComponent(dealId)}/interactions/${encodeURIComponent(interactionId)}`),
    createDealInteraction: (id: string, body: CrmDealInteractionInput, idempotencyKey: string) => call<CrmDealInteractionCreateResult>(`/dashboard/crm/deals/${encodeURIComponent(id)}/interactions`, "POST", body, idempotencyKey),
    createStage: (pipelineId: string, body: JsonObject) => call<CrmStage>(`/dashboard/crm/pipelines/${encodeURIComponent(pipelineId)}/stages`, "POST", body),
    updateStage: (id: string, body: JsonObject) => call<CrmStage>(`/dashboard/crm/stages/${encodeURIComponent(id)}`, "PATCH", body),
    reorderStages: (pipelineId: string, body: JsonObject) => call<CrmStage[]>(`/dashboard/crm/pipelines/${encodeURIComponent(pipelineId)}/stages/order`, "PUT", body),
    deactivateStage: (id: string, body: JsonObject) => call<JsonObject>(`/dashboard/crm/stages/${encodeURIComponent(id)}/deactivate`, "POST", body),
    listCustomers: (query: { limit?: number; cursor?: string; q?: string; ownerMembershipId?: string; archived?: boolean } = {}) => call<CrmPage<CrmCustomer>>(queryPath("/dashboard/crm/customers", query)),
    getCustomer: (id: string) => call<CrmCustomer>(`/dashboard/crm/customers/${encodeURIComponent(id)}`),
    possibleCustomerDuplicates: (id: string, query: { includeArchived?: boolean } = {}) => call<{ items: CrmCustomerDuplicate[] }>(queryPath(`/dashboard/crm/customers/${encodeURIComponent(id)}/possible-duplicates`, query)),
    assignCustomerOwner: (id: string, body: { ownerMembershipId: string | null; expectedVersion: number }) => call<CrmCustomerAssignment>(`/dashboard/crm/customers/${encodeURIComponent(id)}/owner`, "PATCH", body),
    archiveCustomer: (id: string, expectedVersion: number) => call<CrmCustomerArchive>(`/dashboard/crm/customers/${encodeURIComponent(id)}`, "DELETE", { expectedVersion }),
    restoreCustomer: (id: string, expectedVersion: number) => call<CrmCustomerRestore>(`/dashboard/crm/customers/${encodeURIComponent(id)}/restore`, "POST", { expectedVersion }),
    createCustomer: (body: JsonObject, idempotencyKey?: string) => call<CrmCustomer>("/dashboard/crm/customers", "POST", body, idempotencyKey),
    patchCustomer: (id: string, body: JsonObject) => call<CrmCustomer>(`/dashboard/crm/customers/${encodeURIComponent(id)}`, "PATCH", body),
    listFarms: (customerId: string, query: { limit?: number; cursor?: string; q?: string } = {}) => call<CrmPage<CrmFarm>>(queryPath(`/dashboard/crm/customers/${encodeURIComponent(customerId)}/farms`, query)),
    getFarm: (id: string) => call<CrmFarm>(`/dashboard/crm/farms/${encodeURIComponent(id)}`),
    createFarm: (customerId: string, body: JsonObject, idempotencyKey?: string) => call<CrmFarm>(`/dashboard/crm/customers/${encodeURIComponent(customerId)}/farms`, "POST", body, idempotencyKey),
    patchFarm: (id: string, body: JsonObject) => call<CrmFarm>(`/dashboard/crm/farms/${encodeURIComponent(id)}`, "PATCH", body),
    listContacts: (query: { limit?: number; cursor?: string; q?: string; customerId?: string; ownerMembershipId?: string } = {}) => call<CrmPage<CrmContact>>(queryPath("/dashboard/crm/contacts", query)),
    createContact: (customerId: string, body: JsonObject) => call<CrmContact>(`/dashboard/crm/customers/${encodeURIComponent(customerId)}/contacts`, "POST", body),
    patchContact: (id: string, body: JsonObject) => call<CrmContact>(`/dashboard/crm/contacts/${encodeURIComponent(id)}`, "PATCH", body),
    listTags: () => call<{ items: CrmTag[] }>("/dashboard/crm/tags"),
    createTag: (body: JsonObject, idempotencyKey?: string) => call<CrmTag>("/dashboard/crm/tags", "POST", body, idempotencyKey),
    patchTag: (id: string, body: JsonObject) => call<CrmTag>(`/dashboard/crm/tags/${encodeURIComponent(id)}`, "PATCH", body),
    archiveTag: (id: string, expectedUpdatedAt: string) => call<unknown>(`/dashboard/crm/tags/${encodeURIComponent(id)}`, "DELETE", { expectedUpdatedAt }),
    setDealTags: (id: string, body: JsonObject) => call<{ id: string; version: number; tagIds: string[] }>(`/dashboard/crm/deals/${encodeURIComponent(id)}/tags`, "PUT", body),
    listActivities: (query: Record<string, string | number | undefined> = {}) => call<CrmPage<CrmActivity>>(queryPath("/dashboard/crm/activities", query)),
    createActivity: (body: JsonObject) => call<CrmActivity>("/dashboard/crm/activities", "POST", body),
    completeActivity: (id: string, expectedVersion: number) => call<CrmActivity>(`/dashboard/crm/activities/${encodeURIComponent(id)}/complete`, "POST", { expectedVersion }),
    reassignActivity: (id: string, ownerMembershipId: string, expectedVersion: number) => call<CrmActivity>(`/dashboard/crm/activities/${encodeURIComponent(id)}/reassign`, "POST", { ownerMembershipId, expectedVersion }),
    listGoals: (query: Record<string, string | undefined> = {}) => call<{ items: CrmGoal[] }>(queryPath("/dashboard/crm/goals", query)),
    putGoal: (body: JsonObject) => call<CrmGoal>("/dashboard/crm/goals", "PUT", body),
    goalPerformance: (query: { from: string; to: string; ownerMembershipId?: string }) => call<{ items: JsonObject[] }>(queryPath("/dashboard/crm/goals/performance", query)),
    pipelineMetrics: (pipelineId?: string) => call<{ asOf: string; items: JsonObject[] }>(queryPath("/dashboard/crm/metrics/pipeline-summary", { pipelineId })),
    commercialMetrics: (query: { from: string; to: string }) => call<JsonObject>(queryPath("/dashboard/crm/metrics/commercial", query)),
    salespersonMetrics: (query: { from: string; to: string }) => call<JsonObject>(queryPath("/dashboard/crm/metrics/salespeople", query)),
  };
}

