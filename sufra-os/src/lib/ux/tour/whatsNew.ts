/**
 * "What's new" — short notes tied to a screen; the sidebar shows a gold dot on a screen with notes the person has not seen,
 * and opening the screen marks them seen (after Planet CRM's lib/whatsNew.ts). Pure + a tiny localStorage store.
 * Tested in tour.test.ts.
 */
import type { Localized } from "@/data/types";

export interface WhatsNew {
  id: string;
  /** ISO date */
  date: string;
  /** the screen (nav path) the note belongs to */
  path: string;
  title: Localized;
  body?: Localized;
  roles?: string[];
}

export const WHATS_NEW: WhatsNew[] = [
  { id: "2026-12-search", date: "2026-12-09", path: "/orders", title: { ar: "بحث شامل بمعاينة", en: "Global search with preview" }, body: { ar: "⌘K يدوّر في الطلبات والأصناف والزباين والموردين ويعرض التفاصيل جنبها.", en: "⌘K searches orders, items, customers and suppliers with a preview beside them." } },
  { id: "2026-12-customers-filters", date: "2026-12-09", path: "/customers", title: { ar: "فلاتر أسرع للزباين", en: "Faster customer filters" }, body: { ar: "اضغط «+ فلتر» واختار الحقل والقيمة — والشاشة بتفتكر اختيارك.", en: "Press “+ Filter”, pick a field and value — the screen remembers it." } },
  { id: "2026-12-journal-kpis", date: "2026-12-09", path: "/finance", title: { ar: "أرقام القيود في لمحة", en: "Journal totals at a glance" }, roles: ["owner", "admin", "accountant", "manager"] },
];

const KEY = "sufra.whatsNew.seen";
/** notes older than this never show a dot (a new device must not light up the whole menu) */
export const WHATS_NEW_MAX_AGE_DAYS = 45;

const isUnder = (path: string, navPath: string) => path === navPath || path.startsWith(`${navPath}/`);

export function unseenFor(navPath: string, seen: ReadonlySet<string>, role: string, now = Date.now(), list: WhatsNew[] = WHATS_NEW): WhatsNew[] {
  const minAt = now - WHATS_NEW_MAX_AGE_DAYS * 86_400_000;
  return list.filter((w) => !seen.has(w.id) && (!w.roles?.length || w.roles.includes(role)) && Date.parse(w.date) >= minAt && (isUnder(w.path, navPath) || isUnder(navPath, w.path)));
}

/** the ids to mark seen when the person opens `pathname` */
export function seenOnVisit(pathname: string, seen: ReadonlySet<string>, role: string, now = Date.now(), list: WhatsNew[] = WHATS_NEW): string[] {
  return list.filter((w) => !seen.has(w.id) && (!w.roles?.length || w.roles.includes(role)) && isUnder(pathname, w.path) && Date.parse(w.date) >= now - WHATS_NEW_MAX_AGE_DAYS * 86_400_000).map((w) => w.id);
}

// ── the store (per device) ─────────────────────────────────────────────────
let seenCache: Set<string> | null = null;
const subs = new Set<() => void>();
export function readSeen(): Set<string> {
  if (seenCache) return seenCache;
  try {
    seenCache = new Set(JSON.parse(globalThis.localStorage?.getItem(KEY) ?? "[]") as string[]);
  } catch {
    seenCache = new Set();
  }
  return seenCache;
}
export function markSeen(ids: string[]) {
  if (!ids.length) return;
  const next = new Set(readSeen());
  ids.forEach((i) => next.add(i));
  seenCache = next;
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify([...next]));
  } catch {
    /* blocked */
  }
  subs.forEach((f) => f());
}
export function subscribeSeen(f: () => void) {
  subs.add(f);
  return () => void subs.delete(f);
}
