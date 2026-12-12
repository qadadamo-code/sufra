/**
 * SupabaseAdapter — same Repo contract, backed by Postgres (RLS) + Realtime.
 *
 *  - camelCase ⇄ snake_case on top-level keys (jsonb contents stay as written).
 *  - Writes are optimistic: listeners get the new row immediately (optimistic: true), then the
 *    server row (or a rollback event + thrown error).
 *  - Offline: writes go to a persisted outbox and are replayed in order when the connection returns;
 *    reads fall back to the last rows seen for that collection.
 *  - Realtime: one channel per restaurant, postgres_changes filtered by restaurant_id.
 */
import { createClient, isAuthRetryableFetchError, type RealtimeChannel, type SupabaseClient } from "@supabase/supabase-js";
import { uuid } from "@/lib/id";
import { nowIso } from "@/lib/time";
import { loadJSON, saveJSON } from "@/lib/storage";
import { authErrorOf, deviceId } from "@/auth/device";
import { ACTOR_REQUIRED_EVENT, actorErrorOf, actorToken, setActor, takeActor } from "@/auth/actor";
import { applyChange, runQuery } from "../query";
import type { AuthApi, AuthUser, ChangeEvent, GuestApi, HistoryApi, Insertable, SecurityApi, SecuritySession, UnverifiedWrite, Patch, Query, Repo, SyncStatus, Unsubscribe } from "../repo";
import { TABLE_NAMES, type CollectionName, type Membership, type Restaurant, type RowOf } from "../types";

type AnyRow = { id: string } & Record<string, unknown>;
/** actor: the acting person's token when the write was made (0170); rid: its restaurant (for the offline flag) */
type OutboxOp = { op: "insert" | "update" | "delete"; c: CollectionName; id: string; data?: Record<string, unknown>; at: string; tries?: number; actor?: string | null; rid?: string | null };
/** tables whose writes the server checks against the acting person (0170 sensitive_guard / delete guards) */
const GUARDED = new Set<string>(["order_items", "payments", "cash_movements", "checks", "orders"]);
/** of those, the ones the owner can review when a queued write could not be verified */
const FLAGGABLE = new Set<string>(["order_items", "payments", "cash_movements", "checks"]);

const OUTBOX_KEY = "sufra-os.outbox";
/** tables in the Realtime publication (see migration) */
const REALTIME: CollectionName[] = ["orders", "orderItems", "serviceCalls", "tables", "checks", "payments", "reservations", "menuItems", "conversations", "messages", "stockRequests", "mfgSettings"];
/** never select pin_hash (column privilege is revoked anyway) */
/** rows per request: the API never returns more than this in one answer */
const PAGE = 1000;
const MEMBERSHIP_COLS = "id,restaurant_id,user_id,name,role,branch_ids,phone,email,color,has_pin,active,last_seen_at,created_at,updated_at";

export const toSnake = (k: string) => k.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase());
export const toCamel = (k: string) => k.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
/** generated / server-owned columns the client must not send */
const READ_ONLY = new Set(["hasPin"]);
export function rowToDb(r: Record<string, unknown>) {
  const o: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) if (v !== undefined && !READ_ONLY.has(k)) o[toSnake(k)] = v;
  return o;
}
export function rowFromDb<T>(r: Record<string, unknown>): T {
  const o: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) o[toCamel(k)] = v;
  return o as T;
}

function isNetworkError(e: unknown) {
  const msg = String((e as { message?: string })?.message ?? e);
  return (typeof navigator !== "undefined" && navigator.onLine === false) || /fetch|network|Load failed|timeout/i.test(msg);
}

export class SupabaseAdapter implements Repo {
  readonly kind = "supabase" as const;
  readonly client: SupabaseClient;
  private recovering = false;
  private cache = new Map<CollectionName, Map<string, AnyRow>>();
  private listeners = new Set<{ cols: Set<string> | null; rid: string | null; cb: (e: ChangeEvent) => void }>();
  private channels = new Map<string, { ch: RealtimeChannel; refs: number }>();
  private syncListeners = new Set<(s: SyncStatus) => void>();
  private outbox: OutboxOp[] = loadJSON<OutboxOp[]>(OUTBOX_KEY, []);
  /**
   * The last answer to each query, kept current by every change event. A screen opened again shows these rows at
   * once (peek) while a fresh read runs in the background, instead of an empty page until the network answers.
   */
  private results = new Map<string, { c: CollectionName; q: Query<AnyRow> | undefined; rows: AnyRow[] }>();
  /** reads already on their way: the same query asked by several parts of a screen goes to the server once */
  private inflight = new Map<string, Promise<AnyRow[]>>();
  private flushing = false;
  private status: SyncStatus;
  /** while the outbox replays an op: the token it was made with (null = none), instead of the current one */
  private pinnedActor: { token: string | null } | null = null;

  constructor(url: string, anonKey: string) {
    // x-sufra-device: this device's random id — PIN throttling per device, device approval, audit chain (0120/0121)
    // x-sufra-actor: the acting person on this device (0170, src/auth/actor.ts), added per request so it follows PIN changes
    const withActor: typeof fetch = (input, init) => {
      const token = this.pinnedActor ? this.pinnedActor.token : actorToken();
      if (!token) return fetch(input, init);
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      headers.set("x-sufra-actor", token);
      return fetch(input, { ...init, headers });
    };
    this.client = createClient(url, anonKey, { auth: { persistSession: true, autoRefreshToken: true }, global: { headers: { "x-sufra-device": deviceId() }, fetch: withActor } });
    // a reset link is read while the client starts, before the app listens: remember it
    this.client.auth.onAuthStateChange((e) => {
      if (e === "PASSWORD_RECOVERY") this.recovering = true;
    });
    const online = typeof navigator === "undefined" ? true : navigator.onLine;
    this.status = { mode: "cloud", online, pending: this.outbox.length, peers: 0, lastSyncAt: null, error: null };
    if (typeof window !== "undefined") {
      window.addEventListener("online", () => {
        this.setStatus({ online: true });
        void this.flush();
      });
      window.addEventListener("offline", () => this.setStatus({ online: false }));
    }
  }

  async ready() {
    await this.client.auth.getSession();
    void this.flush();
  }

  /* ───────── helpers ───────── */

  private table(c: CollectionName) {
    return this.client.from(TABLE_NAMES[c]);
  }
  private cacheOf(c: CollectionName) {
    let m = this.cache.get(c);
    if (!m) this.cache.set(c, (m = new Map()));
    return m;
  }
  private setStatus(p: Partial<SyncStatus>) {
    this.status = { ...this.status, ...p };
    for (const cb of this.syncListeners) cb(this.status);
  }
  private emit(e: ChangeEvent) {
    if (e.row && e.id !== "*" && !e.rollback) {
      for (const r of this.results.values()) {
        if (r.c === e.collection) r.rows = applyChange(r.rows, e.type, e.id, e.row as unknown as AnyRow, r.q);
      }
    } else if (e.rollback) {
      for (const [k, r] of this.results) if (r.c === e.collection) this.results.delete(k);
    }
    const rid = (e.row as AnyRow | undefined)?.restaurantId ?? null;
    for (const l of this.listeners) {
      if (l.cols && !l.cols.has(e.collection)) continue;
      if (l.rid && rid && rid !== l.rid) continue;
      l.cb(e);
    }
  }
  private remember(c: CollectionName, rows: AnyRow[]) {
    const m = this.cacheOf(c);
    for (const r of rows) m.set(r.id, r);
  }

  /* ───────── reads ───────── */

  /** The last known answer to exactly this query, without waiting; throws when there is none yet. */
  peek<C extends CollectionName>(c: C, q?: Query<RowOf<C>>): RowOf<C>[] {
    const hit = this.results.get(JSON.stringify([c, q ?? null]));
    if (!hit) throw new Error("not cached");
    return hit.rows as unknown as RowOf<C>[];
  }

  async list<C extends CollectionName>(c: C, q?: Query<RowOf<C>>): Promise<RowOf<C>[]> {
    const key = JSON.stringify([c, q ?? null]);
    const running = this.inflight.get(key);
    if (running) return running as unknown as Promise<RowOf<C>[]>;
    const p = this.fetchList(c, q).then(
      (rows) => {
        this.inflight.delete(key);
        // a read that met no server (offline fallback) must not replace the remembered answer with a partial one
        if (rows.fresh) this.results.set(key, { c, q: q as Query<AnyRow> | undefined, rows: rows.rows as unknown as AnyRow[] });
        return rows.rows;
      },
      (e) => {
        this.inflight.delete(key);
        throw e;
      },
    );
    this.inflight.set(key, p as unknown as Promise<AnyRow[]>);
    return p;
  }

  private async fetchList<C extends CollectionName>(c: C, q?: Query<RowOf<C>>): Promise<{ rows: RowOf<C>[]; fresh: boolean }> {
    const build = () => {
      let req = this.table(c).select(c === "memberships" ? MEMBERSHIP_COLS : "*");
      if (q?.where)
        for (const [k, v] of Object.entries(q.where)) {
          if (v === undefined) continue;
          if (Array.isArray(v)) req = req.in(toSnake(k), v);
          else if (v === null) req = req.is(toSnake(k), null);
          else req = req.eq(toSnake(k), v as string | number | boolean);
        }
      if (q?.contains) for (const [k, v] of Object.entries(q.contains)) if (v !== undefined) req = req.contains(toSnake(k), [v]);
      if (q?.gte) for (const [k, v] of Object.entries(q.gte)) if (v !== undefined) req = req.gte(toSnake(k), v);
      if (q?.lte) for (const [k, v] of Object.entries(q.lte)) if (v !== undefined) req = req.lte(toSnake(k), v);
      for (const o of q?.orderBy ?? []) req = req.order(toSnake(o.field), { ascending: o.dir !== "desc" });
      return req;
    };
    const fail = (error: unknown) => {
      if (isNetworkError(error)) {
        this.setStatus({ online: false });
        const known = this.results.get(JSON.stringify([c, q ?? null]));
        return { rows: (known ? known.rows : runQuery(this.cacheOf(c).values() as Iterable<RowOf<C>>, q)) as RowOf<C>[], fresh: false };
      }
      throw error;
    };
    const first = await (q?.limit ? build().limit(q.limit) : build());
    if (first.error) return fail(first.error);
    let data = first.data as unknown as Record<string, unknown>[];
    // The server hands back at most PAGE rows per request. A table that reached it is read again page by page in a
    // fixed order, so a long journal or movement list is never cut short without anyone noticing.
    if (!q?.limit && data.length >= PAGE) {
      data = [];
      for (let from = 0; ; from += PAGE) {
        const page = await build().order("id").range(from, from + PAGE - 1);
        if (page.error) return fail(page.error);
        const rows = page.data as unknown as Record<string, unknown>[];
        data.push(...rows);
        if (rows.length < PAGE) break;
      }
    }
    const rows = data.map((r) => rowFromDb<AnyRow>(r));
    this.remember(c, rows);
    this.setStatus({ online: true, lastSyncAt: nowIso(), error: null });
    this.lastReadOk = Date.now();
    // the server answers again: writes that waited send now, not only on the browser's "online" event or a reload
    if (this.outbox.length) void this.flush();
    return { rows: rows as unknown as RowOf<C>[], fresh: true };
  }

  async get<C extends CollectionName>(c: C, id: string): Promise<RowOf<C> | null> {
    const rows = await this.list(c, { where: { id } } as Query<RowOf<C>>);
    return rows[0] ?? null;
  }

  /* ───────── writes (optimistic + outbox) ───────── */

  private async send(op: OutboxOp): Promise<AnyRow | null> {
    const t = this.table(op.c);
    const sel = op.c === "memberships" ? MEMBERSHIP_COLS : "*";
    if (op.op === "insert") {
      // the cashier may write the audit log but not read it back (RLS), so it is sent without a select
      if (op.c === "auditLog") {
        const { error } = await t.insert(rowToDb(op.data!));
        if (error) throw error;
        return op.data as AnyRow;
      }
      const { data, error } = await t.insert(rowToDb(op.data!)).select(sel).single();
      if (error && error.code === "42501" && /row-level security/i.test(error.message)) {
        // a role allowed to write a row but not to read it (e.g. a cashier posting ledger entries): write it without reading it back
        const again = await t.insert(rowToDb(op.data!));
        if (again.error) throw again.error;
        return op.data as AnyRow;
      }
      if (error) throw error;
      return rowFromDb<AnyRow>(data as unknown as Record<string, unknown>);
    }
    if (op.op === "update") {
      const { data, error } = await t.update(rowToDb(op.data!)).eq("id", op.id).select(sel).single();
      if (error) throw error;
      return rowFromDb<AnyRow>(data as unknown as Record<string, unknown>);
    }
    const { error } = await t.delete().eq("id", op.id);
    if (error) throw error;
    return null;
  }

  private async write(op: OutboxOp, optimisticRow: AnyRow | undefined): Promise<AnyRow | null> {
    const type = op.op;
    if (optimisticRow) {
      if (type === "delete") this.cacheOf(op.c).delete(op.id);
      else this.cacheOf(op.c).set(op.id, optimisticRow);
      this.emit({ collection: op.c, type, id: op.id, row: optimisticRow as never, optimistic: true, origin: "local" });
    }
    if (!this.status.online || this.outbox.length) {
      this.enqueue(op);
      return optimisticRow ?? null;
    }
    // a change to a row whose insert is still on its way waits for it: else the server finds no row yet
    //
    const key = `${op.c}:${op.id}`;
    if (op.op !== "insert") await this.inserting.get(key)?.catch(() => undefined);
    let doneInsert: (() => void) | null = null;
    if (op.op === "insert") this.inserting.set(key, new Promise<void>((res) => (doneInsert = res)));
    try {
      const row = await this.send(op);
      if (row) this.cacheOf(op.c).set(row.id, row);
      this.emit({ collection: op.c, type, id: op.id, row: (row ?? optimisticRow) as never, origin: "local" });
      this.setStatus({ lastSyncAt: nowIso(), error: null });
      return row;
    } catch (e) {
      if (isNetworkError(e)) {
        this.setStatus({ online: false });
        this.enqueue(op);
        return optimisticRow ?? null;
      }
      this.emit({ collection: op.c, type, id: op.id, origin: "local", rollback: true });
      this.setStatus({ error: String((e as Error).message ?? e) });
      // nobody valid is acting on this device any more (token ended, revoked, other device): back to the PIN screen
      if (actorErrorOf(e) === "actor_required" && typeof window !== "undefined") window.dispatchEvent(new CustomEvent(ACTOR_REQUIRED_EVENT));
      throw e;
    } finally {
      if (doneInsert) {
        (doneInsert as () => void)();
        this.inserting.delete(key);
      }
    }
  }
  /** inserts on their way, by "collection:id" */
  private inserting = new Map<string, Promise<void>>();

  private enqueue(op: OutboxOp) {
    // the write keeps the person who made it: replayed later with that token, whoever is signed in by then
    if (op.actor === undefined) op.actor = actorToken();
    if (op.rid === undefined) op.rid = ((op.data?.restaurantId as string | undefined) ?? (this.cacheOf(op.c).get(op.id)?.restaurantId as string | undefined)) ?? null;
    this.outbox.push(op);
    saveJSON(OUTBOX_KEY, this.outbox);
    this.setStatus({ pending: this.outbox.length });
    this.retrySoon();
  }
  /** a waiting write is tried again by itself a few seconds later */
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private lastReadOk = 0;
  private retrySoon(ms = 4000) {
    if (this.retryTimer || typeof window === "undefined") return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.flush().then(() => {
        if (this.outbox.length) this.retrySoon(Math.min(ms * 2, 60_000));
      });
    }, ms);
  }

  /** Replays queued writes in order. Network errors stop the flush; server rejections drop the op. */
  async flush() {
    if (this.flushing || !this.outbox.length) return;
    this.flushing = true;
    try {
      while (this.outbox.length) {
        const op = this.outbox[0];
        try {
          this.pinnedActor = GUARDED.has(TABLE_NAMES[op.c]) ? { token: op.actor ?? null } : null;
          const row = await this.send(op);
          if (row) this.emit({ collection: op.c, type: op.op, id: op.id, row: row as never, origin: "local" });
        } catch (e) {
          this.pinnedActor = null;
          // a write the server keeps refusing with a "network" error while the device is online (too big, blocked) would
          // hold every later write back for good: after 6 tries it is dropped and the error shown
          // (only when reads reach the server at the same time: a real outage keeps every write waiting)
          const serverUp = Date.now() - this.lastReadOk < 30_000;
          op.tries = (op.tries ?? 0) + 1;
          if (isNetworkError(e) && !(serverUp && op.tries >= 6)) {
            saveJSON(OUTBOX_KEY, this.outbox);
            this.setStatus({ online: false });
            break;
          }
          // 0170: a sensitive write made offline that the server can't verify now (token expired, approval typed
          // offline) is handed to the owner instead of being lost or trusted
          const why = actorErrorOf(e);
          if (why && op.rid && FLAGGABLE.has(TABLE_NAMES[op.c])) {
            const flagged = await this.flagUnverified(op, why);
            if (flagged === "offline") {
              saveJSON(OUTBOX_KEY, this.outbox);
              this.setStatus({ online: false });
              break;
            }
          }
          this.emit({ collection: op.c, type: op.op, id: op.id, origin: "local", rollback: true });
          this.setStatus({ error: String((e as Error).message ?? e) });
        } finally {
          this.pinnedActor = null;
        }
        this.outbox.shift();
        saveJSON(OUTBOX_KEY, this.outbox);
        this.setStatus({ pending: this.outbox.length, lastSyncAt: nowIso(), online: true });
      }
    } finally {
      this.flushing = false;
    }
  }

  /** hands a refused queued write to the owner's review list (security_unverified); "offline" = try again later */
  private async flagUnverified(op: OutboxOp, why: string): Promise<"ok" | "offline" | "failed"> {
    try {
      const { error } = await this.client.rpc("security_flag_unverified", {
        p_restaurant_id: op.rid, p_table: TABLE_NAMES[op.c], p_op: op.op, p_row_id: op.id, p_data: rowToDb(op.data ?? {}), p_reason: why, p_queued_at: op.at,
      });
      if (error) return isNetworkError(error) ? "offline" : "failed";
      return "ok";
    } catch (e) {
      return isNetworkError(e) ? "offline" : "failed";
    }
  }

  async insert<C extends CollectionName>(c: C, input: Insertable<RowOf<C>>): Promise<RowOf<C>> {
    const now = nowIso();
    const row = { createdAt: now, updatedAt: now, ...(input as object), id: (input as { id?: string }).id ?? uuid() } as AnyRow;
    const out = await this.write({ op: "insert", c, id: row.id, data: row, at: now }, row);
    return (out ?? row) as unknown as RowOf<C>;
  }

  /**
   * Many rows in a few requests (500 per request) instead of one request per row. Offline, or with writes still
   * queued, the rows go through the outbox one by one as before so their order is kept.
   */
  async insertMany<C extends CollectionName>(c: C, rows: Insertable<RowOf<C>>[]): Promise<RowOf<C>[]> {
    if (!rows.length) return [];
    if (!this.status.online || this.outbox.length || rows.length === 1) {
      const out: RowOf<C>[] = [];
      for (const r of rows) out.push(await this.insert(c, r));
      return out;
    }
    const now = nowIso();
    const full = rows.map((input) => ({ createdAt: now, updatedAt: now, ...(input as object), id: (input as { id?: string }).id ?? uuid() }) as AnyRow);
    for (const row of full) {
      this.cacheOf(c).set(row.id, row);
      this.emit({ collection: c, type: "insert", id: row.id, row: row as never, optimistic: true, origin: "local" });
    }
    const sel = c === "memberships" ? MEMBERSHIP_COLS : "*";
    const out: AnyRow[] = [];
    for (let i = 0; i < full.length; i += 500) {
      const part = full.slice(i, i + 500);
      const { data, error } = await this.table(c).insert(part.map(rowToDb)).select(sel);
      if (error) {
        if (isNetworkError(error)) {
          // the server never answered: keep these and the rest in the outbox, in order
          this.setStatus({ online: false });
          for (const row of full.slice(i)) this.enqueue({ op: "insert", c, id: row.id, data: row, at: now });
          return [...out, ...full.slice(i)] as unknown as RowOf<C>[];
        }
        for (const row of full.slice(i)) this.emit({ collection: c, type: "insert", id: row.id, origin: "local", rollback: true });
        this.setStatus({ error: String(error.message ?? error) });
        throw error;
      }
      for (const raw of (data ?? []) as unknown as Record<string, unknown>[]) {
        const row = rowFromDb<AnyRow>(raw);
        this.cacheOf(c).set(row.id, row);
        this.emit({ collection: c, type: "insert", id: row.id, row: row as never, origin: "local" });
        out.push(row);
      }
    }
    this.setStatus({ lastSyncAt: nowIso(), error: null });
    return out as unknown as RowOf<C>[];
  }

  async update<C extends CollectionName>(c: C, id: string, patch: Patch<RowOf<C>>): Promise<RowOf<C>> {
    const now = nowIso();
    const cur = this.cacheOf(c).get(id);
    const optimistic = cur ? ({ ...cur, ...(patch as object), updatedAt: now } as AnyRow) : undefined;
    const out = await this.write({ op: "update", c, id, data: { ...(patch as object), updatedAt: now }, at: now }, optimistic);
    return (out ?? optimistic ?? { id, ...(patch as object) }) as unknown as RowOf<C>;
  }

  async remove<C extends CollectionName>(c: C, id: string): Promise<void> {
    const cur = this.cacheOf(c).get(id) ?? ({ id } as AnyRow);
    await this.write({ op: "delete", c, id, at: nowIso() }, cur);
  }

  /* ───────── realtime ───────── */

  subscribe(collections: CollectionName[] | "*", restaurantId: string | null, cb: (e: ChangeEvent) => void): Unsubscribe {
    const l = { cols: collections === "*" ? null : new Set<string>(collections), rid: restaurantId, cb };
    this.listeners.add(l);
    const wantsRealtime = collections === "*" || collections.some((c) => REALTIME.includes(c));
    if (restaurantId && wantsRealtime) this.retainChannel(restaurantId);
    return () => {
      this.listeners.delete(l);
      if (restaurantId && wantsRealtime) this.releaseChannel(restaurantId);
    };
  }

  private retainChannel(rid: string) {
    const cur = this.channels.get(rid);
    if (cur) {
      cur.refs++;
      return;
    }
    let ch = this.client.channel(`restaurant:${rid}`);
    for (const c of REALTIME) {
      ch = ch.on("postgres_changes", { event: "*", schema: "public", table: TABLE_NAMES[c], filter: `restaurant_id=eq.${rid}` }, (payload) => {
        const type = payload.eventType === "INSERT" ? "insert" : payload.eventType === "UPDATE" ? "update" : "delete";
        const raw = (type === "delete" ? payload.old : payload.new) as Record<string, unknown>;
        // a row too big for the live feed comes without its columns (Supabase sends `errors`): read it from the table
        const errs = (payload as { errors?: unknown }).errors;
        if (type !== "delete" && errs && (!Array.isArray(errs) || errs.length)) {
          const id = typeof raw?.id === "string" ? raw.id : null;
          void (id ? this.list(c, { where: { id } } as never) : c === "mfgSettings" ? this.list(c) : Promise.resolve([])).then((rows) => {
            for (const r of rows as unknown as AnyRow[]) {
              this.cacheOf(c).set(r.id, r);
              this.emit({ collection: c, type: "update", id: r.id, row: r as never, origin: "server" });
            }
          }).catch(() => undefined);
          return;
        }
        const row = rowFromDb<AnyRow>(raw);
        if (type === "delete") this.cacheOf(c).delete(row.id);
        else this.cacheOf(c).set(row.id, row);
        this.setStatus({ lastSyncAt: nowIso(), online: true });
        this.emit({ collection: c, type, id: row.id, row: row as never, origin: "server" });
      });
    }
    ch.subscribe((state) => {
      if (state === "SUBSCRIBED") this.setStatus({ online: true, error: null });
      if (state === "CHANNEL_ERROR" || state === "TIMED_OUT") this.setStatus({ error: `realtime ${state.toLowerCase()}` });
    });
    this.channels.set(rid, { ch, refs: 1 });
  }

  /**
   * Live rows for one owner that is not a restaurant (e.g. a market supplier): one channel per `${column}=eq.${value}`,
   * so the client only subscribes to its own rows (RLS still applies on the server). Events reach `subscribe` listeners
   * like any other change; `useLive` re-reads on them.
   */
  watchRows(collections: CollectionName[], column: string, value: string): Unsubscribe {
    const key = `rows:${column}:${value}:${collections.join(",")}`;
    const cur = this.channels.get(key);
    if (cur) cur.refs++;
    else {
      let ch = this.client.channel(key);
      for (const c of collections) {
        ch = ch.on("postgres_changes", { event: "*", schema: "public", table: TABLE_NAMES[c], filter: `${column}=eq.${value}` }, (payload) => {
          const type = payload.eventType === "INSERT" ? "insert" : payload.eventType === "UPDATE" ? "update" : "delete";
          const row = rowFromDb<AnyRow>((type === "delete" ? payload.old : payload.new) as Record<string, unknown>);
          if (!row?.id) return;
          if (type === "delete") this.cacheOf(c).delete(row.id);
          else this.cacheOf(c).set(row.id, row);
          this.emit({ collection: c, type, id: row.id, row: row as never, origin: "server" });
        });
      }
      ch.subscribe();
      this.channels.set(key, { ch, refs: 1 });
    }
    return () => this.releaseChannel(key);
  }

  private releaseChannel(rid: string) {
    const cur = this.channels.get(rid);
    if (!cur) return;
    if (--cur.refs <= 0) {
      void this.client.removeChannel(cur.ch);
      this.channels.delete(rid);
    }
  }

  sync() {
    return this.status;
  }
  onSync(cb: (s: SyncStatus) => void): Unsubscribe {
    this.syncListeners.add(cb);
    return () => this.syncListeners.delete(cb);
  }

  /* ───────── auth ───────── */

  private toUser(u: { id: string; email?: string | null; user_metadata?: Record<string, unknown> } | null | undefined): AuthUser | null {
    if (!u) return null;
    return { id: u.id, email: u.email ?? "", name: String(u.user_metadata?.full_name ?? u.email ?? "") };
  }

  auth: AuthApi = {
    current: async () => {
      const { data, error } = await this.client.auth.getSession();
      // an expired access token is refreshed here; when that fails only because the network is down, the saved
      // sign-in is still there, so say "offline" instead of "signed out"
      if (!data.session && error && isAuthRetryableFetchError(error)) throw Object.assign(new Error("offline"), { code: "offline", cause: error });
      return this.toUser(data.session?.user);
    },
    signInWithPassword: async (email, password) => {
      const { data, error } = await this.client.auth.signInWithPassword({ email, password });
      if (error) throw Object.assign(new Error("invalid_credentials"), { code: "invalid_credentials", cause: error });
      return this.toUser(data.user)!;
    },
    signOut: async () => {
      // local: signing out one phone or PC must not sign out every other device on the same account (the default is global)
      await this.client.auth.signOut({ scope: "local" });
    },
    sendPasswordReset: async (email, redirectTo) => {
      const { error } = await this.client.auth.resetPasswordForEmail(email, { redirectTo });
      if (error) throw error;
    },
    updatePassword: async (password) => {
      const { error } = await this.client.auth.updateUser({ password });
      if (error) throw error;
    },
    onRecovery: (cb) => {
      if (this.recovering) {
        this.recovering = false;
        queueMicrotask(cb);
      }
      const { data } = this.client.auth.onAuthStateChange((e) => e === "PASSWORD_RECOVERY" && cb());
      return () => data.subscription.unsubscribe();
    },
    onChange: (cb) => {
      const { data } = this.client.auth.onAuthStateChange((_e, session) => cb(this.toUser(session?.user)));
      return () => data.subscription.unsubscribe();
    },
    myMemberships: async () => {
      const u = await this.auth.current();
      if (!u) return [];
      const { data, error } = await this.client.from("memberships").select(MEMBERSHIP_COLS).eq("user_id", u.id).eq("active", true);
      if (error) throw error;
      const ms = (data as unknown as Record<string, unknown>[]).map((r) => rowFromDb<Membership>(r));
      if (!ms.length) return [];
      const { data: rs, error: e2 } = await this.client.from("restaurants").select("*").in("id", ms.map((m) => m.restaurantId));
      if (e2) throw e2;
      const byId = new Map((rs as Record<string, unknown>[]).map((r) => [r.id as string, rowFromDb<Restaurant>(r)]));
      return ms.flatMap((m) => (byId.has(m.restaurantId) ? [{ membership: m, restaurant: byId.get(m.restaurantId)! }] : []));
    },
    verifyPin: async (restaurantId, membershipId, pin) => {
      const { data, error } = await this.client.rpc("verify_staff_pin", { p_restaurant_id: restaurantId, p_membership_id: membershipId, p_pin: pin });
      if (error) throw authErrorOf(error);
      return data ? rowFromDb<Membership>(takeActor(data as Record<string, unknown>, restaurantId)) : null;
    },
    verifyAnyPin: async (restaurantId, pin) => {
      const { data, error } = await this.client.rpc("verify_any_pin", { p_restaurant_id: restaurantId, p_pin: pin });
      if (error) throw authErrorOf(error);
      return data ? rowFromDb<Membership>(takeActor(data as Record<string, unknown>, restaurantId)) : null;
    },
    verifyApproverPin: async (restaurantId, pin, ids) => {
      const { data, error } = await this.client.rpc("verify_approver_pin", { p_restaurant_id: restaurantId, p_pin: pin, p_ids: ids });
      if (error) throw authErrorOf(error);
      return data ? rowFromDb<Membership>(data as Record<string, unknown>) : null;
    },
    setMemberPassword: async (restaurantId, membershipId, password) => {
      const { error } = await this.client.rpc("set_member_password", { p_restaurant_id: restaurantId, p_membership_id: membershipId, p_password: password });
      if (error) throw error;
    },
    setMemberEmail: async (restaurantId, membershipId, email) => {
      const { error } = await this.client.rpc("set_member_email", { p_restaurant_id: restaurantId, p_membership_id: membershipId, p_email: email });
      if (error) throw error;
    },
    linkDevice: async (phone, pin) => {
      const { data, error } = await this.client.rpc("link_device", { p_phone: phone, p_pin: pin });
      if (error) throw authErrorOf(error);
      return data as { ok: boolean; reason?: "email"; email?: string; password?: string; restaurant_id?: string; membership_id?: string; name?: string };
    },
    changeMyPin: async (restaurantId, membershipId, oldPin, newPin) => {
      const { error } = await this.client.rpc("change_my_pin", { p_restaurant_id: restaurantId, p_membership_id: membershipId, p_old: oldPin, p_new: newPin });
      if (error) throw authErrorOf(error);
    },
    setPin: async (restaurantId, membershipId, pin) => {
      const { error } = await this.client.rpc("set_staff_pin", { p_restaurant_id: restaurantId, p_membership_id: membershipId, p_pin: pin });
      if (error) throw error;
    },
    pinRoster: async (restaurantId) => {
      const { data, error } = await this.client.rpc("pin_roster", { p_restaurant_id: restaurantId });
      if (error) throw error;
      return ((data as Record<string, unknown>[]) ?? []).map((r) => rowFromDb<Membership>(r));
    },
    // security (0170): the acting person on a shared device — src/auth/actor.ts
    startActor: async (restaurantId) => {
      const { data, error } = await this.client.rpc("actor_from_password", { p_restaurant_id: restaurantId });
      if (error) {
        if (error.message === "reauth_required") return false;
        throw authErrorOf(error);
      }
      const r = data as { id?: string; actor_token?: string; actor_expires?: string } | null;
      if (!r?.id || !r.actor_token || !r.actor_expires) return false;
      setActor({ token: r.actor_token, expires: r.actor_expires, membershipId: r.id, restaurantId });
      return true;
    },
    endActor: async (restaurantId) => {
      try {
        if (actorToken()) await this.client.rpc("actor_end", { p_restaurant_id: restaurantId });
      } finally {
        setActor(null);
      }
    },
    deviceStatus: async (restaurantId) => {
      const { data, error } = await this.client.rpc("security_device_status", { p_restaurant_id: restaurantId });
      if (error) throw authErrorOf(error);
      const r = data as { status?: string; sessionRevoked?: boolean; actor?: string | null } | null;
      return r ? { status: r.status ?? "new", sessionRevoked: !!r.sessionRevoked, actor: r.actor ?? null } : null;
    },
    // security (0120): device registry + Supabase Auth TOTP — src/auth/mfa.ts
    registerDevice: async (restaurantId, label) => {
      const { data, error } = await this.client.rpc("security_device_register", { p_restaurant_id: restaurantId, p_label: label });
      if (error) throw authErrorOf(error);
      return (data as string | null) ?? null;
    },
    mfa: {
      status: async () => {
        const [{ data: aal }, { data: f }] = await Promise.all([this.client.auth.mfa.getAuthenticatorAssuranceLevel(), this.client.auth.mfa.listFactors()]);
        const totp = (f?.totp ?? []).filter((x) => x.status === "verified");
        return { current: aal?.currentLevel ?? null, next: aal?.nextLevel ?? null, factors: totp.map((x) => ({ id: x.id, name: x.friendly_name ?? "" })) };
      },
      enroll: async (name) => {
        const { data, error } = await this.client.auth.mfa.enroll({ factorType: "totp", friendlyName: name });
        if (error) throw error;
        return { factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret, uri: data.totp.uri };
      },
      verify: async (factorId, code) => {
        const { error } = await this.client.auth.mfa.challengeAndVerify({ factorId, code });
        if (error) throw Object.assign(new Error("mfa_code_wrong"), { code: "mfa_code_wrong", cause: error });
      },
      unenroll: async (factorId) => {
        const { error } = await this.client.auth.mfa.unenroll({ factorId });
        if (error) throw error;
      },
    },
  };

  /* ───────── guest RPCs (anon) ───────── */

  // security centre (0120/0121): every call is checked again on the server (owner/admin, aal2 when TOTP is on)
  security: SecurityApi = {
    overview: async (restaurantId) => {
      const { data, error } = await this.client.rpc("security_overview", { p_restaurant_id: restaurantId });
      if (error) throw authErrorOf(error);
      return data as Awaited<ReturnType<SecurityApi["overview"]>>;
    },
    devices: async (restaurantId) => {
      const { data, error } = await this.client
        .from("security_devices")
        .select("device_id, status, label, user_agent, first_seen_at, last_seen_at, last_ip")
        .eq("restaurant_id", restaurantId)
        .order("last_seen_at", { ascending: false })
        .limit(200);
      if (error) throw error;
      return (data ?? []).map((r) => ({ deviceId: r.device_id, status: r.status, label: r.label, userAgent: r.user_agent, firstSeen: r.first_seen_at, lastSeen: r.last_seen_at, lastIp: r.last_ip }));
    },
    setDevice: async (restaurantId, device, status, label) => {
      const { error } = await this.client.rpc("security_set_device", { p_restaurant_id: restaurantId, p_device_id: device, p_status: status, p_label: label ?? null });
      if (error) throw authErrorOf(error);
    },
    clearLocks: async (restaurantId) => {
      const { data, error } = await this.client.rpc("security_clear_pin_locks", { p_restaurant_id: restaurantId });
      if (error) throw authErrorOf(error);
      return Number(data ?? 0);
    },
    saveSettings: async (restaurantId, patch) => {
      const { data, error } = await this.client.rpc("security_save_settings", { p_restaurant_id: restaurantId, p_patch: patch });
      if (error) throw authErrorOf(error);
      return (data ?? {}) as Awaited<ReturnType<SecurityApi["saveSettings"]>>;
    },
    verifyAudit: async (restaurantId) => {
      const { data, error } = await this.client.rpc("audit_chain_verify", { p_restaurant_id: restaurantId });
      if (error) throw authErrorOf(error);
      return data as Awaited<ReturnType<SecurityApi["verifyAudit"]>>;
    },
    // 0170: sessions, remote sign-out, offline writes waiting for the owner, the saved permission matrix
    sessions: async (restaurantId) => {
      const { data, error } = await this.client.rpc("security_sessions", { p_restaurant_id: restaurantId });
      if (error) throw authErrorOf(error);
      return (data ?? []) as SecuritySession[];
    },
    revokeSession: async (restaurantId, sessionId) => {
      const { data, error } = await this.client.rpc("security_revoke_session", { p_restaurant_id: restaurantId, p_session_id: sessionId });
      if (error) throw authErrorOf(error);
      return data as { signedOut: boolean };
    },
    revokeMember: async (restaurantId, membershipId) => {
      const { data, error } = await this.client.rpc("security_revoke_member_sessions", { p_restaurant_id: restaurantId, p_membership_id: membershipId });
      if (error) throw authErrorOf(error);
      return data as { tokens: number; sessions: number; shared: boolean };
    },
    revokeDevice: async (restaurantId, device, block = false) => {
      const { data, error } = await this.client.rpc("security_revoke_device", { p_restaurant_id: restaurantId, p_device_id: device, p_block: block });
      if (error) throw authErrorOf(error);
      return data as { tokens: number; signedOut: boolean; shared: boolean; blocked: boolean };
    },
    unverified: async (restaurantId) => {
      const { data, error } = await this.client.rpc("security_unverified_list", { p_restaurant_id: restaurantId });
      if (error) throw authErrorOf(error);
      return (data ?? []) as UnverifiedWrite[];
    },
    resolveUnverified: async (restaurantId, id, approve) => {
      const { data, error } = await this.client.rpc("security_resolve_unverified", { p_restaurant_id: restaurantId, p_id: id, p_approve: approve });
      if (error) throw authErrorOf(error);
      return data as "approved" | "rejected";
    },
    permissionMatrix: async (restaurantId) => {
      const { data, error } = await this.client.rpc("permission_matrix", { p_restaurant_id: restaurantId });
      if (error) throw authErrorOf(error);
      return (data ?? null) as Record<string, string[]> | null;
    },
  };

  history: HistoryApi = {
    list: async (restaurantId, limit = 150) => {
      const { data, error } = await this.client
        .from("change_log")
        .select("id, table_name, row_id, op, before, after, source, undone_at, created_at")
        .eq("restaurant_id", restaurantId)
        .order("id", { ascending: false })
        .limit(limit);
      if (error) throw error;
      return (data ?? []).map((r) => ({ id: r.id, table: r.table_name, rowId: r.row_id, op: r.op, before: r.before, after: r.after, source: r.source, undoneAt: r.undone_at, createdAt: r.created_at }));
    },
    countSince: async (restaurantId, iso) => {
      const { count, error } = await this.client.from("change_log").select("id", { count: "exact", head: true }).eq("restaurant_id", restaurantId).gt("created_at", iso);
      if (error) throw error;
      return count ?? 0;
    },
    undo: async (id) => {
      const { error } = await this.client.rpc("undo_change", { p_id: id });
      if (error) throw error;
    },
    undoMany: async (ids) => {
      const { data, error } = await this.client.rpc("undo_changes", { p_ids: ids });
      if (error) throw error;
      return Number(data ?? 0);
    },
    restoreTo: async (restaurantId, iso) => {
      const { data, error } = await this.client.rpc("restore_to", { p_restaurant_id: restaurantId, p_ts: iso });
      if (error) throw error;
      return Number(data ?? 0);
    },
    prune: async (restaurantId) => {
      const { error } = await this.client.rpc("prune_change_log", { p_restaurant_id: restaurantId });
      if (error) throw error;
    },
  };

  guest: GuestApi = {
    menu: async (slug, tableCode) => {
      const { data, error } = await this.client.rpc("guest_menu", { p_slug: slug, p_table_code: tableCode ?? null });
      if (error) throw error;
      return (data as never) ?? null;
    },
    placeOrder: async (slug, input) => {
      const { data, error } = await this.client.rpc("guest_place_order", {
        p_slug: slug, p_table_code: input.tableCode ?? null, p_mode: input.mode, p_lines: input.lines, p_customer: input.customer ?? null, p_note: input.note ?? "",
      });
      if (error) throw error;
      return data as { orderId: string; number: number };
    },
    callWaiter: async (slug, tableCode, type, text = "") => {
      const { data, error } = await this.client.rpc("guest_call_waiter", { p_slug: slug, p_table_code: tableCode, p_type: type, p_text: text });
      if (error) throw error;
      return data as { id: string };
    },
    orderStatus: async (slug, orderId) => {
      const { data, error } = await this.client.rpc("guest_order_status", { p_slug: slug, p_order_id: orderId });
      if (error) throw error;
      return (data as never) ?? null;
    },
  };
}
