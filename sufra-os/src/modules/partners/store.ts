/**
 * The Partners & Trust state: one immutable snapshot in memory, stored on the shared data layer (collection
 * `partnerDocs` → LocalAdapter IndexedDB in the demo, Supabase partner_docs with RLS in the cloud). Every mutation goes
 * through `commit`, which writes the audit trail, notifies subscribers (React via useSyncExternalStore, api.ts events)
 * and hands the row difference (./rows.ts) to the attached writer (./sync.ts). Without a writer (unit tests, before the
 * sync is connected) changes stay in memory. Rows read back from the data layer re-hydrate the state.
 */
import { useSyncExternalStore } from "react";
import type { AuditEntry, PartnersState } from "@/data/partnerTypes";
import { uuid } from "@/lib/id";
import { seedPartners } from "./seed";
import { diffRows, type RowDiff } from "./rows";

type Listener = (next: PartnersState, prev: PartnersState) => void;

export interface PartnersWriter {
  apply(diff: RowDiff): Promise<void>;
}

let state: PartnersState | null = null;
let hydrated = false;
let writer: PartnersWriter | null = null;
let pending = 0;
let afterWrite: (() => void) | null = null;
let lastError: Error | null = null;
const listeners = new Set<Listener>();
let clock: () => string = () => new Date().toISOString();

/** tests and the demo "time travel" control replace the clock */
export const setClock = (f: () => string) => void (clock = f);
export const now = () => clock();

export function getState(): PartnersState {
  if (!state) state = seedPartners(now());
  return state;
}

/** true once rows from the data layer have been read */
export const isHydrated = () => hydrated;
/** the last write the data layer refused (shown by the screens), cleared by the next good write */
export const writeError = () => lastError;

function notify(next: PartnersState, prev: PartnersState) {
  for (const l of listeners) l(next, prev);
}

function write(prev: PartnersState, next: PartnersState) {
  if (!writer) return;
  const diff = diffRows(prev, next);
  if (!diff.inserts.length && !diff.updates.length && !diff.removes.length) return;
  pending++;
  const w = writer;
  void w
    .apply(diff)
    .then(() => void (lastError = null))
    .catch((e: unknown) => {
      lastError = e instanceof Error ? e : new Error(String(e));
      console.warn("[partners] write failed", e);
    })
    .finally(() => {
      pending--;
      if (pending === 0) afterWrite?.();
    });
}

/** state read from the data layer (never written back); ignored while our own writes are in flight */
export function hydrate(next: PartnersState) {
  if (pending > 0) return;
  const prev = getState();
  state = next;
  hydrated = true;
  notify(next, prev);
}

/** replace the whole state and store the difference (tests pass persist=false through `notify=false` too) */
export function replaceState(next: PartnersState, notifyListeners = true) {
  const prev = getState();
  state = next;
  write(prev, next);
  if (notifyListeners) notify(next, prev);
}

export function resetDemo() {
  replaceState(seedPartners(now()));
}

/** the sync connects a writer; `onSettled` runs when the last write in flight has landed (re-read) */
export function attachWriter(w: PartnersWriter | null, onSettled: (() => void) | null = null) {
  writer = w;
  afterWrite = onSettled;
  if (!w) hydrated = false;
}

/** count an outside write (the first-run seed) as in flight */
export function track(p: Promise<unknown>) {
  pending++;
  void p.finally(() => {
    pending--;
    if (pending === 0) afterWrite?.();
  });
}

export function subscribe(l: Listener): () => void {
  listeners.add(l);
  return () => void listeners.delete(l);
}

export interface AuditInput {
  actor: string;
  action: string;
  entity: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
}

const device = () => {
  try {
    return typeof navigator !== "undefined" ? (navigator.userAgent.match(/\(([^)]+)\)/)?.[1] ?? "web").slice(0, 60) : "server";
  } catch {
    return "web";
  }
};

/** apply a change; `audit` lines are appended (append-only) */
export function commit(fn: (s: PartnersState) => PartnersState, audit: AuditInput[] = []): PartnersState {
  const prev = getState();
  let next = fn(prev);
  if (audit.length) {
    const at = now();
    const entries: AuditEntry[] = audit.map((a) => ({ id: uuid(), at, actor: a.actor, action: a.action, entity: a.entity, entityId: a.entityId, before: a.before ?? null, after: a.after ?? null, device: device() }));
    next = { ...next, audit: [...entries, ...next.audit].slice(0, 5000) };
  }
  state = next;
  write(prev, next);
  notify(next, prev);
  return next;
}

/** next serial for readable codes (P-000123, D-000045 …) */
export function nextCode(prefix: string): string {
  let n = 0;
  commit((s) => {
    n = s.seq + 1;
    return { ...s, seq: n };
  });
  return `${prefix}-${String(n).padStart(6, "0")}`;
}

/** React: select a slice; re-renders when the selected value changes by reference */
export function usePartnersState<T>(select: (s: PartnersState) => T): T {
  return useSyncExternalStore(
    (cb) => subscribe(() => cb()),
    () => select(getState()),
    () => select(getState()),
  );
}
