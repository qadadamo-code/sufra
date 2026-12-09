/**
 * React bindings for the data layer.
 *
 *   const db = useDb();                                     // scoped to the current restaurant
 *   const { data: calls } = useLive("serviceCalls", { where: { status: "open" }, orderBy: [{ field: "createdAt" }] });
 *   const { data: table } = useRow("tables", id);
 *   await db.update("serviceCalls", id, { status: "ack" });  // every useLive watching it updates (this tab + other tabs/devices)
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { ChangeEvent, Insertable, Patch, Query, Repo, SyncStatus } from "./repo";
import type { CollectionName, RowOf } from "./types";
import { applyChange } from "./query";
import { nowIso } from "@/lib/time";

const RepoCtx = createContext<Repo | null>(null);
const ScopeCtx = createContext<{ restaurantId: string | null; branchId: string | null; actorId: string | null }>({ restaurantId: null, branchId: null, actorId: null });

export function DataProvider({ repo, children }: { repo: Repo; children: ReactNode }) {
  return <RepoCtx.Provider value={repo}>{children}</RepoCtx.Provider>;
}

/** Set by the session provider: which restaurant/branch/staff member the UI is acting as. */
export function ScopeProvider({ restaurantId, branchId, actorId, children }: { restaurantId: string | null; branchId: string | null; actorId: string | null; children: ReactNode }) {
  const v = useMemo(() => ({ restaurantId, branchId, actorId }), [restaurantId, branchId, actorId]);
  return <ScopeCtx.Provider value={v}>{children}</ScopeCtx.Provider>;
}

export function useRepo(): Repo {
  const r = useContext(RepoCtx);
  if (!r) throw new Error("useRepo outside DataProvider");
  return r;
}
export const useScope = () => useContext(ScopeCtx);

/** Tenant-scoped data access: restaurantId is injected into every query and insert. */
export interface Db {
  repo: Repo;
  restaurantId: string;
  branchId: string | null;
  actorId: string | null;
  list<C extends CollectionName>(c: C, q?: Query<RowOf<C>>): Promise<RowOf<C>[]>;
  get<C extends CollectionName>(c: C, id: string): Promise<RowOf<C> | null>;
  insert<C extends CollectionName>(c: C, row: Omit<Insertable<RowOf<C>>, "restaurantId">): Promise<RowOf<C>>;
  update<C extends CollectionName>(c: C, id: string, patch: Patch<RowOf<C>>): Promise<RowOf<C>>;
  remove<C extends CollectionName>(c: C, id: string): Promise<void>;
  /** append to audit_log as the acting staff member */
  audit(action: string, entity: CollectionName | string, entityId: string | null, data?: Record<string, unknown>, approvedBy?: string | null): Promise<void>;
}

export function scopeQuery<C extends CollectionName>(c: C, restaurantId: string, q?: Query<RowOf<C>>): Query<RowOf<C>> {
  const key = c === "restaurants" ? "id" : "restaurantId";
  return { ...q, where: { ...(q?.where ?? {}), [key]: restaurantId } as Query<RowOf<C>>["where"] };
}

export function makeDb(repo: Repo, restaurantId: string, branchId: string | null, actorId: string | null): Db {
  return {
    repo,
    restaurantId,
    branchId,
    actorId,
    list: (c, q) => repo.list(c, scopeQuery(c, restaurantId, q)),
    get: async (c, id) => {
      const r = await repo.get(c, id);
      const rid = c === "restaurants" ? (r as { id?: string } | null)?.id : (r as { restaurantId?: string } | null)?.restaurantId;
      return r && rid === restaurantId ? r : null;
    },
    insert: (c, row) => repo.insert(c, { ...(row as object), restaurantId } as unknown as Insertable<RowOf<typeof c>>),
    update: (c, id, patch) => repo.update(c, id, patch),
    remove: (c, id) => repo.remove(c, id),
    audit: async (action, entity, entityId, data = {}, approvedBy = null) => {
      await repo.insert("auditLog", { restaurantId, branchId, actorId, action, entity, entityId, data, approvedBy, createdAt: nowIso() } as Insertable<RowOf<"auditLog">>);
    },
  };
}

/**
 * التعديلات المعلقة (Saqr 2026-12-08): inside a settings page (اعدادات التشغيل، ثوابت النظام) a write to the settings
 * tables is held as a draft until «حفظ التعديلات». useDb answers with the draft applied, and useLive shows it.
 */
export interface DraftApi {
  tables: ReadonlySet<CollectionName>;
  version: number;
  patchOf(c: CollectionName, id: string): Record<string, unknown> | null;
  put(c: CollectionName, id: string, patch: Record<string, unknown>): void;
}
const DraftCtx = createContext<DraftApi | null>(null);
export const DraftContext = DraftCtx;
const withDraft = <T,>(draft: DraftApi | null, c: CollectionName, row: T): T => {
  if (!draft || !row || !draft.tables.has(c)) return row;
  const p = draft.patchOf(c, (row as unknown as { id: string }).id);
  return p ? ({ ...row, ...p } as T) : row;
};

/** writes straight to the database, past any draft (actions that must happen now) */
export function useDbNow(): Db {
  const repo = useRepo();
  const { restaurantId, branchId, actorId } = useScope();
  if (!restaurantId) throw new Error("useDb needs a restaurant in scope (inside the app shell)");
  return useMemo(() => makeDb(repo, restaurantId, branchId, actorId), [repo, restaurantId, branchId, actorId]);
}

export function useDb(): Db {
  const base = useDbNow();
  const draft = useContext(DraftCtx);
  return useMemo(() => {
    if (!draft) return base;
    return {
      ...base,
      list: async (c, q) => (await base.list(c, q)).map((r) => withDraft(draft, c, r)),
      get: async (c, id) => withDraft(draft, c, await base.get(c, id)),
      update: async (c, id, patch) => {
        if (!draft.tables.has(c)) return base.update(c, id, patch);
        draft.put(c, id, patch as Record<string, unknown>);
        const cur = await base.get(c, id);
        return { ...(cur as object), ...(draft.patchOf(c, id) ?? {}) } as never;
      },
    } as Db;
    // the draft's functions are stable; its version only changes what useLive shows
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, draft?.tables, draft?.put]);
}

export interface Live<T> {
  data: T[];
  loading: boolean;
  error: Error | null;
  refresh: () => void;
}

type Peekable = { peek?: <C extends CollectionName>(c: C, q?: Query<RowOf<C>>) => RowOf<C>[] };

/**
 * Live query. Re-renders on any change to the collection — from this tab (optimistic), other tabs
 * (LocalAdapter BroadcastChannel) or other devices (Supabase Realtime).
 * Scoped to the current restaurant unless `opts.unscoped`.
 */
export function useLive<C extends CollectionName>(c: C, q?: Query<RowOf<C>>, opts: { enabled?: boolean; unscoped?: boolean; also?: CollectionName[] } = {}): Live<RowOf<C>> {
  const repo = useRepo();
  const { restaurantId } = useScope();
  const enabled = opts.enabled !== false && (opts.unscoped || !!restaurantId);
  const key = JSON.stringify([c, q, restaurantId, opts.unscoped, opts.also]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const query = useMemo(() => (opts.unscoped || !restaurantId ? q : scopeQuery(c, restaurantId, q)), [key]);
  const peek = (repo as Peekable).peek;
  const [state, setState] = useState<{ data: RowOf<C>[]; loading: boolean; error: Error | null; key: string }>(() => {
    if (enabled && peek) {
      try {
        return { data: (peek as (c: CollectionName, q?: unknown) => RowOf<C>[]).call(repo, c, query), loading: false, error: null, key };
      } catch {
        /* not ready yet */
      }
    }
    return { data: [], loading: enabled, error: null, key };
  });
  const seq = useRef(0);

  const fetchNow = useCallback(() => {
    if (!enabled) return;
    const my = ++seq.current;
    repo.list(c, query).then(
      (rows) => my === seq.current && setState({ data: rows, loading: false, error: null, key }),
      (err: Error) => my === seq.current && setState((s) => ({ ...s, loading: false, error: err })),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repo, key, enabled]);

  useEffect(() => {
    if (!enabled) return;
    if (state.key !== key) setState((s) => ({ ...s, key, loading: true }));
    fetchNow();
    // a burst of writes (a bulk pass saving hundreds of rows) must not refetch the whole collection after each one:
    // wait for a quiet moment, but never longer than 2 s, so the screen stays live without flooding the connection
    let timer: ReturnType<typeof setTimeout> | null = null;
    let first = 0;
    const refetchSoon = () => {
      if (timer) clearTimeout(timer);
      const now = Date.now();
      if (!first) first = now;
      const wait = Math.max(0, Math.min(350, 2000 - (now - first)));
      timer = setTimeout(() => {
        first = 0;
        timer = null;
        fetchNow();
      }, wait);
    };
    const cols = [c, ...(opts.also ?? [])];
    const off = repo.subscribe(cols, opts.unscoped ? null : restaurantId, (e: ChangeEvent) => {
      if (e.collection === c && e.row && e.id !== "*" && !e.rollback) {
        // instant (optimistic) patch
        setState((s) => ({ ...s, data: applyChange(s.data as never[], e.type, e.id, e.row as never, query as never) as RowOf<C>[] }));
        // A write made here comes back as the full saved row: the patch above is already the truth, so reading the
        // whole table again after every save only slowed saving down (and multiplied by every screen watching it).
        // Rows from other devices (realtime) may arrive without their large columns, so those still get a re-read.
        if (e.origin === "local") return;
      }
      refetchSoon();
    });
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repo, key, enabled]);

  // a query switched off (e.g. useRow with no id) answers nothing, never the rows of the query it ran before:
  // the register showed the last check's total on an empty new ticket because of that
  const draft = useContext(DraftCtx);
  const drafted = draft?.tables.has(c) ? draft : null;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const data = useMemo(() => (drafted ? state.data.map((r) => withDraft(drafted, c, r)) : state.data), [state.data, drafted, drafted?.version]);
  return { data: enabled ? data : EMPTY, loading: enabled && state.loading, error: state.error, refresh: fetchNow };
}
const EMPTY: never[] = [];

/** One row by id, live. */
export function useRow<C extends CollectionName>(c: C, id: string | null | undefined) {
  const live = useLive(c, { where: { id: id ?? "" } } as Query<RowOf<C>>, { enabled: !!id });
  return { data: (live.data[0] ?? null) as RowOf<C> | null, loading: live.loading, error: live.error };
}

/** Sync/online status for the indicator. */
export function useSync(): SyncStatus {
  const repo = useRepo();
  return useSyncExternalStore(
    (cb) => repo.onSync(cb),
    () => repo.sync(),
    () => repo.sync(),
  );
}

/** Wrap an async mutation with pending/error state (optimistic updates already flow through useLive). */
export function useMutation<A extends unknown[], R>(fn: (...a: A) => Promise<R>) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const run = useCallback(
    async (...a: A) => {
      setPending(true);
      setError(null);
      try {
        return await fn(...a);
      } catch (e) {
        setError(e as Error);
        throw e;
      } finally {
        setPending(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fn],
  );
  return { run, pending, error };
}
