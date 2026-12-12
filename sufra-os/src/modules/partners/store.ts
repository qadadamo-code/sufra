/**
 * The Partners & Trust state: one immutable snapshot, persisted in the browser (demo). Public applications are
 * mirrored to the `partner_docs` table through /api/partners when the owner has configured it (./docs.ts). Every mutation goes through `commit`, which
 * writes the audit trail and notifies subscribers (React via useSyncExternalStore, and the cloud mirror).
 */
import { useSyncExternalStore } from "react";
import type { AuditEntry, PartnersState } from "@/data/partnerTypes";
import { uuid } from "@/lib/id";
import { withDefaults } from "./policy";
import { seedPartners } from "./seed";

const KEY = "sufra.partners.v1";
type Listener = (next: PartnersState, prev: PartnersState) => void;

let state: PartnersState | null = null;
const listeners = new Set<Listener>();
let clock: () => string = () => new Date().toISOString();

/** tests and the demo "time travel" control replace the clock */
export const setClock = (f: () => string) => void (clock = f);
export const now = () => clock();

function load(): PartnersState {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : null;
    if (raw) {
      const s = JSON.parse(raw) as PartnersState;
      if (s?.version === 1 && Array.isArray(s.partners)) return { ...s, policy: withDefaults(s.policy) };
    }
  } catch {
    /* private mode / corrupt: fall back to the seed */
  }
  return seedPartners(now());
}

function persist(s: PartnersState) {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* quota / private mode: the session still works in memory */
  }
}

export function getState(): PartnersState {
  if (!state) state = load();
  return state;
}

/** replace the whole state (tests, reset, cloud pull) */
export function replaceState(next: PartnersState, notify = true) {
  const prev = getState();
  state = next;
  persist(next);
  if (notify) for (const l of listeners) l(next, prev);
}

export function resetDemo() {
  replaceState(seedPartners(now()));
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
  persist(next);
  for (const l of listeners) l(next, prev);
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
