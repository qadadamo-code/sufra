/**
 * Menu Studio visit counters (docs/spec/menu-studio.md). Counts only — no IP, phone or device id is stored.
 * Cloud: guest_menu_hit (anon, refs must be this restaurant's own category / item ids) and menu_stats (members).
 * Local mode: the same counters in localStorage, so the demo shows numbers on the same device.
 */
import { loadJSON, saveJSON } from "@/lib/storage";

export type MenuHitKind = "visit" | "category" | "item" | "order_click" | "whatsapp";
export interface MenuStatRow {
  day: string;
  kind: MenuHitKind;
  ref: string;
  hits: number;
}

const KEY = "sufra.menuStats.v1";
type Store = Record<string, Record<string, number>>; // slug → "day|kind|ref" → hits

export function cairoDay(at = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

export function localHit(slug: string, kind: MenuHitKind, ref = "", at = new Date()) {
  const s = loadJSON<Store>(KEY, {});
  const k = `${cairoDay(at)}|${kind}|${kind === "visit" || kind === "order_click" || kind === "whatsapp" ? "" : ref.slice(0, 80)}`;
  const m = (s[slug] ??= {});
  m[k] = Math.min((m[k] ?? 0) + 1, 10_000_000);
  saveJSON(KEY, s);
}

export function localStats(slug: string, days: number, now = new Date()): MenuStatRow[] {
  const from = cairoDay(new Date(now.getTime() - (days - 1) * 86_400_000));
  const m = loadJSON<Store>(KEY, {})[slug] ?? {};
  return Object.entries(m)
    .map(([k, hits]) => {
      const [day, kind, ref] = k.split("|");
      return { day, kind: kind as MenuHitKind, ref: ref ?? "", hits };
    })
    .filter((r) => r.day >= from);
}

export interface MenuStatsSummary {
  visits: number;
  orderClicks: number;
  whatsapp: number;
  /** one value per day, oldest first (days long) */
  daily: { day: string; visits: number }[];
  topItems: { id: string; hits: number }[];
  topCategories: { id: string; hits: number }[];
}

export function summarize(rows: MenuStatRow[], days: number, now = new Date()): MenuStatsSummary {
  const sum = (k: MenuHitKind) => rows.filter((r) => r.kind === k).reduce((a, r) => a + r.hits, 0);
  const top = (k: MenuHitKind) => {
    const m = new Map<string, number>();
    for (const r of rows) if (r.kind === k && r.ref) m.set(r.ref, (m.get(r.ref) ?? 0) + r.hits);
    return [...m].map(([id, hits]) => ({ id, hits })).sort((a, b) => b.hits - a.hits || a.id.localeCompare(b.id)).slice(0, 5);
  };
  const daily = Array.from({ length: days }, (_, i) => {
    const day = cairoDay(new Date(now.getTime() - (days - 1 - i) * 86_400_000));
    return { day, visits: rows.filter((r) => r.kind === "visit" && r.day === day).reduce((a, r) => a + r.hits, 0) };
  });
  return { visits: sum("visit"), orderClicks: sum("order_click"), whatsapp: sum("whatsapp"), daily, topItems: top("item"), topCategories: top("category") };
}
