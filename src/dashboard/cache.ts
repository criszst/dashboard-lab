export interface DashboardCacheSnapshot<T> {
  data: T | undefined;
  error: unknown;
  updatedAt: number;
  isFetching: boolean;
  isInvalidated: boolean;
}

interface CacheEntry<T = unknown> {
  snapshot: DashboardCacheSnapshot<T>;
  request?: Promise<T>;
  revision: number;
  loader?: () => Promise<T>;
  sharedRequestKey?: readonly unknown[];
}

const emptySnapshot: DashboardCacheSnapshot<unknown> = Object.freeze({
  data: undefined,
  error: undefined,
  updatedAt: 0,
  isFetching: false,
  isInvalidated: false,
});

function keyId(key: readonly unknown[]) {
  return JSON.stringify(key);
}

export class DashboardDataCache {
  private readonly entries = new Map<string, { key: readonly unknown[]; entry: CacheEntry }>();
  private readonly listeners = new Set<() => void>();
  private readonly sharedRequests = new Map<string, Promise<unknown>>();
  private readonly watchedPrefixes = new Map<string, { prefix: readonly unknown[]; count: number }>();
  private generation = 0;

  constructor(
    readonly staleTimeMs = 45_000,
    private readonly now: () => number = Date.now,
  ) {}

  getSnapshot<T>(key: readonly unknown[]): DashboardCacheSnapshot<T> {
    return (this.entries.get(keyId(key))?.entry.snapshot as DashboardCacheSnapshot<T> | undefined)
      ?? emptySnapshot as DashboardCacheSnapshot<T>;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  watch(prefix: readonly unknown[]) {
    const id = keyId(prefix);
    const current = this.watchedPrefixes.get(id);
    this.watchedPrefixes.set(id, { prefix: [...prefix], count: (current?.count ?? 0) + 1 });
    return () => {
      const watcher = this.watchedPrefixes.get(id);
      if (!watcher) return;
      if (watcher.count <= 1) this.watchedPrefixes.delete(id);
      else watcher.count -= 1;
    };
  }

  private emit() {
    for (const listener of this.listeners) listener();
  }

  private write<T>(key: readonly unknown[], update: (snapshot: DashboardCacheSnapshot<T>) => DashboardCacheSnapshot<T>) {
    const id = keyId(key);
    const current = this.entries.get(id)?.entry as CacheEntry<T> | undefined;
    const entry: CacheEntry<T> = current ?? { snapshot: emptySnapshot as DashboardCacheSnapshot<T>, revision: 0 };
    entry.snapshot = update(entry.snapshot);
    this.entries.set(id, { key: [...key], entry: entry as CacheEntry });
    this.emit();
  }

  fetch<T>(key: readonly unknown[], loader: () => Promise<T>, force = false, sharedRequestKey?: readonly unknown[]): Promise<T> {
    const id = keyId(key);
    let record = this.entries.get(id) as { key: readonly unknown[]; entry: CacheEntry<T> } | undefined;
    if (!record) {
      this.entries.set(id, { key: [...key], entry: { snapshot: emptySnapshot, revision: 0 } });
      record = { key: [...key], entry: this.entries.get(id)!.entry as CacheEntry<T> };
    }
    const { entry } = record;
    entry.loader = loader;
    entry.sharedRequestKey = sharedRequestKey;
    if (entry.request) return entry.request as Promise<T>;
    const snapshot = entry.snapshot;
    const fresh = snapshot.data !== undefined && !snapshot.isInvalidated && this.now() - snapshot.updatedAt < this.staleTimeMs;
    if (!force && fresh) return Promise.resolve(snapshot.data as T);

    this.write<T>(key, (current) => ({ ...current, error: undefined, isFetching: true }));
    const sharedId = sharedRequestKey ? keyId(sharedRequestKey) : null;
    const revision = entry.revision;
    const generation = this.generation;
    let request = sharedId ? this.sharedRequests.get(sharedId) as Promise<T> | undefined : undefined;
    if (!request) {
      request = loader();
      if (sharedId) {
        this.sharedRequests.set(sharedId, request);
        void request.finally(() => {
          if (this.sharedRequests.get(sharedId) === request) this.sharedRequests.delete(sharedId);
        }).catch(() => undefined);
      }
    }
    const normalizedRequest = request.then((data) => {
      const currentEntry = this.entries.get(id)?.entry;
      if (generation !== this.generation || currentEntry !== entry) return data;
      const invalidatedDuringFetch = currentEntry.revision !== revision;
      this.write<T>(key, () => ({ data, error: undefined, updatedAt: this.now(), isFetching: false, isInvalidated: invalidatedDuringFetch }));
      if (invalidatedDuringFetch) {
        const current = this.entries.get(id)?.entry;
        if (current?.request === normalizedRequest) current.request = undefined;
        return this.fetch(key, loader, true, sharedRequestKey);
      }
      return data;
    }).catch((error: unknown) => {
      if (generation === this.generation && this.entries.get(id)?.entry === entry) {
        this.write<T>(key, (current) => ({ ...current, error, isFetching: false }));
      }
      throw error;
    }).finally(() => {
      const current = this.entries.get(id)?.entry;
      if (current?.request === normalizedRequest) current.request = undefined;
    });
    entry.request = normalizedRequest;
    return normalizedRequest;
  }

  invalidate(prefix: readonly unknown[]) {
    let changed = false;
    const refetch: Array<{ key: readonly unknown[]; entry: CacheEntry }> = [];
    for (const { key, entry } of this.entries.values()) {
      if (prefix.every((part, index) => key[index] === part)) {
        if (!entry.snapshot.isInvalidated) {
          entry.revision += 1;
          entry.snapshot = { ...entry.snapshot, isInvalidated: true };
          changed = true;
        }
        if (entry.loader && [...this.watchedPrefixes.values()].some(({ prefix: watched }) => watched.every((part, index) => key[index] === part))) {
          refetch.push({ key, entry });
        }
      }
    }
    if (changed) this.emit();
    for (const { key, entry } of refetch) void this.fetch(key, entry.loader!, true, entry.sharedRequestKey).catch(() => undefined);
  }

  remove(prefix: readonly unknown[]) {
    if (prefix.length === 0) return;
    let changed = false;
    for (const [id, record] of this.entries) {
      if (prefix.every((part, index) => record.key[index] === part)) {
        this.entries.delete(id);
        changed = true;
      }
    }
    if (changed) this.emit();
  }

  isStale(key: readonly unknown[]) {
    const snapshot = this.getSnapshot(key);
    return snapshot.data === undefined || snapshot.isInvalidated || this.now() - snapshot.updatedAt >= this.staleTimeMs;
  }

  clear() {
    if (!this.entries.size) return;
    this.entries.clear();
    this.generation += 1;
    this.sharedRequests.clear();
    this.emit();
  }
}

// Session-only memory cache. REST remains authoritative; invalidations only mark entries stale.
export const dashboardDataCache = new DashboardDataCache(45_000);
