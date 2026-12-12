/**
 * Loyalty & Growth state on the shared data layer (collection `lgDocs` → LocalAdapter IndexedDB / Supabase lg_docs).
 * The screens read one GrowthState from memory; every change is diffed into lg_docs rows (./docs.ts) and written
 * through the attached writer (./sync.ts → useDb). Rows coming back from the change feed re-hydrate the state.
 * Without a writer (unit tests, a POS screen that has not mounted useGrowthSync) changes stay in memory.
 */
import { useSyncExternalStore } from "react";
import type { GrowthState } from "@/data/loyaltyTypes";
import { buildSeed, DEMO_RESTAURANT } from "./seed";
import { diffDocs, rehome, toDocs, type DocDiff } from "./docs";

export interface GrowthWriter {
  apply(diff: DocDiff): Promise<void>;
}

let state: GrowthState | null = null;
let hydrated = false;
let writer: GrowthWriter | null = null;
let pending = 0;
let afterWrite: (() => void) | null = null;
const listeners = new Set<() => void>();
const emit = () => {
  for (const l of listeners) l();
};

function load(): GrowthState {
  if (!state) state = buildSeed();
  return state;
}

export const growthStore = {
  get: load,
  /** true once the rows of the current restaurant have been read */
  isHydrated: () => hydrated,
  /** state read from the data layer (no write back) */
  hydrate(next: GrowthState) {
    if (pending > 0) return; // our own writes are in flight; the sync hook re-hydrates when they land
    state = next;
    hydrated = true;
    emit();
  },
  /** replace the state and persist the difference */
  set(next: GrowthState) {
    const prev = load();
    state = next;
    emit();
    if (!writer) return;
    const diff = diffDocs(toDocs(prev), toDocs(next));
    if (!diff.inserts.length && !diff.updates.length && !diff.removes.length) return;
    pending++;
    const w = writer;
    void w
      .apply(diff)
      .catch((e: unknown) => console.warn("[loyalty] write failed", e))
      .finally(() => {
        pending--;
        if (pending === 0) afterWrite?.();
      });
  },
  update(fn: (s: GrowthState) => GrowthState, audit?: { actor: string; action: string; detail: string }) {
    let next = fn(load());
    if (audit) next = { ...next, audit: [...next.audit, { at: new Date().toISOString(), ...audit }].slice(-500) };
    growthStore.set(next);
  },
  /** demo: back to the seed (persisted through the writer) */
  reset() {
    const rid = load().restaurantId;
    growthStore.set({ ...rehome(buildSeed(), DEMO_RESTAURANT, rid), restaurantId: rid });
  },
  attach(w: GrowthWriter | null, onSettled: (() => void) | null = null) {
    writer = w;
    afterWrite = onSettled;
    if (!w) hydrated = false;
  },
  /** count an outside write (the first-run seed) as in flight */
  track(p: Promise<unknown>) {
    pending++;
    void p.finally(() => {
      pending--;
      if (pending === 0) afterWrite?.();
    });
  },
  /** writes still in flight */
  pending: () => pending,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  /** tests only */
  _clear() {
    state = null;
    hydrated = false;
    writer = null;
    pending = 0;
  },
};

export function useGrowth(): GrowthState {
  return useSyncExternalStore(growthStore.subscribe, load, load);
}

export function useGrowthReady(): boolean {
  return useSyncExternalStore(growthStore.subscribe, growthStore.isHydrated, growthStore.isHydrated);
}
