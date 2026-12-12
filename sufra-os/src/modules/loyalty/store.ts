/**
 * Local store for Loyalty & Growth: the whole GrowthState in memory, persisted per browser (lib/storage never throws).
 * Cloud: the lg_* tables in supabase/migrations/0150_loyalty_growth.sql mirror these collections.
 */
import { useSyncExternalStore } from "react";
import { loadJSON, saveJSON } from "@/lib/storage";
import type { GrowthSettings, GrowthState } from "@/data/loyaltyTypes";
import { buildSeed } from "./seed";
import { DEFAULT_SETTINGS } from "./settings";

const KEY = "sufra.growth.v1";
let state: GrowthState | null = null;
const listeners = new Set<() => void>();

/** Settings saved by an older build get any new keys from the defaults. */
function withDefaults(s: Partial<GrowthSettings> | undefined): GrowthSettings {
  const out = { ...DEFAULT_SETTINGS } as GrowthSettings;
  if (!s) return out;
  for (const k of Object.keys(DEFAULT_SETTINGS) as (keyof GrowthSettings)[]) (out as unknown as Record<string, unknown>)[k] = { ...DEFAULT_SETTINGS[k], ...(s[k] ?? {}) };
  return out;
}

function load(): GrowthState {
  if (state) return state;
  const saved = loadJSON<GrowthState | null>(KEY, null);
  state = saved && Array.isArray(saved.members) ? { ...buildSeed(), ...saved, settings: withDefaults(saved.settings) } : buildSeed();
  return state;
}

export const growthStore = {
  get: load,
  set(next: GrowthState) {
    state = next;
    saveJSON(KEY, next);
    for (const l of listeners) l();
  },
  update(fn: (s: GrowthState) => GrowthState, audit?: { actor: string; action: string; detail: string }) {
    let next = fn(load());
    if (audit) next = { ...next, audit: [...next.audit, { at: new Date().toISOString(), ...audit }].slice(-500) };
    growthStore.set(next);
  },
  reset() {
    growthStore.set(buildSeed());
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

export function useGrowth(): GrowthState {
  return useSyncExternalStore(growthStore.subscribe, load, load);
}
