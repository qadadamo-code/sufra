/**
 * Reopen where you left off (after Planet CRM's lib/lastPlace.ts).
 *
 *  • `rememberPlace(path)` — the last screen of this device (path + query), with the one before it; `placeToRestore()` gives it
 *    back for 12 hours (older = a fresh start, not a "return"). Per-user screens stay in src/auth/lastScreen.ts.
 *  • Per-page query memory — "when I go to another tab and come back, keep me where I was": a page opened from the menu
 *    WITHOUT a query gets its last query back (filters, tab, the open month). A deep link with its own query always wins.
 *    Keys that open things (`new`, `edit`, `print`…) are never restored: coming back must not reopen a dialog.
 *  • Per-page scroll memory — the list scrolls back to where it was.
 *
 * Pure functions take a `Store` so they are tested without a browser (lastPlace.test.ts).
 */

export interface Store {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem?(k: string): void;
}

const memory = new Map<string, string>();
const fallbackStore: Store = { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => void memory.set(k, v), removeItem: (k) => void memory.delete(k) };
function defaultStore(): Store {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.getItem("__probe");
      return localStorage;
    }
  } catch {
    /* blocked */
  }
  return fallbackStore;
}

const KEY = "sufra.lastPlace";
const PREV_KEY = "sufra.prevPlace";
const pageKey = (path: string) => `sufra.pageQ:${path}`;
const scrollKey = (path: string) => `sufra.pageY:${path}`;

/** older than this = a fresh start, not a "return" */
export const LAST_PLACE_MAX_AGE_MS = 12 * 60 * 60 * 1000;
/** a page's saved query is forgotten after a week */
export const PAGE_QUERY_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** screens never remembered: sign-in, guest pages, the bare root */
const SKIP = /^\/(login|r\/|p\/)|^\/?$/;
/** query keys that OPEN something — restoring them would reopen a dialog */
export const TRANSIENT_KEYS = /^(new|add|create|edit|open|print|action|dialog|modal|confirm|delete|scan|focus|token|code|ref)$/i;

const safeParse = <T>(s: string | null): T | null => {
  try {
    return s ? (JSON.parse(s) as T) : null;
  } catch {
    return null;
  }
};
const bare = (p: string) => p.split(/[?#]/)[0];

export function rememberPlace(path: string, now = Date.now(), store: Store = defaultStore()) {
  if (!path || SKIP.test(bare(path))) return;
  try {
    const old = safeParse<{ path?: string; at?: number }>(store.getItem(KEY));
    if (old?.path && bare(old.path) !== bare(path)) store.setItem(PREV_KEY, JSON.stringify(old));
    store.setItem(KEY, JSON.stringify({ path, at: now }));
  } catch {
    /* storage blocked */
  }
}

export function placeToRestore(now = Date.now(), store: Store = defaultStore()): string {
  const v = safeParse<{ path?: unknown; at?: unknown }>(store.getItem(KEY));
  if (!v || typeof v.path !== "string" || !v.path.startsWith("/")) return "";
  if (now - Number(v.at || 0) > LAST_PLACE_MAX_AGE_MS) return "";
  if (SKIP.test(bare(v.path))) return "";
  return v.path;
}

export function previousPlace(store: Store = defaultStore()): string {
  const v = safeParse<{ path?: unknown }>(store.getItem(PREV_KEY));
  return typeof v?.path === "string" ? v.path : "";
}

/** drop the keys that open things; "" when nothing is left */
export function cleanQuery(search: string): string {
  const p = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  for (const k of [...p.keys()]) if (TRANSIENT_KEYS.test(k)) p.delete(k);
  const s = p.toString();
  return s ? `?${s}` : "";
}

export function rememberPageQuery(path: string, search: string, now = Date.now(), store: Store = defaultStore()) {
  if (SKIP.test(path)) return;
  const q = cleanQuery(search);
  try {
    if (q) store.setItem(pageKey(path), JSON.stringify({ q, at: now }));
    else store.removeItem?.(pageKey(path));
  } catch {
    /* blocked */
  }
}

/**
 * The query to put back on a page opened WITHOUT one — or "" (a deep link with its own query always wins).
 */
export function pageQueryToRestore(path: string, currentSearch: string, now = Date.now(), store: Store = defaultStore()): string {
  if (currentSearch && currentSearch !== "?") return "";
  const v = safeParse<{ q?: unknown; at?: unknown }>(store.getItem(pageKey(path)));
  if (!v || typeof v.q !== "string" || !v.q.startsWith("?")) return "";
  if (now - Number(v.at || 0) > PAGE_QUERY_MAX_AGE_MS) return "";
  return cleanQuery(v.q);
}

export function rememberScroll(path: string, y: number, store: Store = defaultStore()) {
  try {
    if (y > 40) store.setItem(scrollKey(path), String(Math.round(y)));
    else store.removeItem?.(scrollKey(path));
  } catch {
    /* blocked */
  }
}

export function scrollToRestore(path: string, store: Store = defaultStore()): number {
  const n = Number(store.getItem(scrollKey(path)) ?? 0);
  return Number.isFinite(n) && n > 0 ? n : 0;
}
